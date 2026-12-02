-- Row-Level Security: tenant isolation at the data layer.
-- docs/adr/0002-tenant-isolation-rls.md
--
-- Request context (set by the API per transaction with set_config(..., true)):
--   app.user_id  — authenticated user
--   app.org_id   — active organization (only honoured if the user is a member, or super admin)

------------------------------------------------------------------------------
-- Context helpers. SECURITY DEFINER so they can read memberships/platform_roles
-- without recursion through RLS; search_path pinned to avoid hijacking.
------------------------------------------------------------------------------
CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;

CREATE FUNCTION app_is_staff(roles text[] DEFAULT ARRAY['super_admin','content_author','content_reviewer'])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM platform_roles WHERE user_id = app_user_id() AND role = ANY (roles))
$$;

-- The org in the session context is only trusted if the user really belongs to it.
CREATE FUNCTION app_org_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT o FROM (SELECT nullif(current_setting('app.org_id', true), '')::uuid AS o) s
  WHERE s.o IS NOT NULL AND (
    EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = s.o AND m.user_id = app_user_id())
    OR EXISTS (SELECT 1 FROM platform_roles p WHERE p.user_id = app_user_id() AND p.role = 'super_admin'))
$$;

CREATE FUNCTION app_has_org_role(roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM memberships WHERE org_id = app_org_id() AND user_id = app_user_id() AND role = ANY (roles))
      OR app_is_staff(ARRAY['super_admin'])
$$;

------------------------------------------------------------------------------
-- Auth helpers: the only way the app role can touch credentials and sessions.
------------------------------------------------------------------------------
CREATE FUNCTION auth_find_user_by_email(p_email text)
RETURNS TABLE (user_id uuid, password_hash text, disabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT id, password_hash, disabled_at IS NOT NULL FROM users WHERE email = p_email::citext
$$;

CREATE FUNCTION auth_find_student(p_class_code text, p_username text)
RETURNS TABLE (user_id uuid, org_id uuid, password_hash text, disabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.id, c.org_id, u.password_hash, u.disabled_at IS NOT NULL
  FROM classes c
  JOIN class_members cm ON cm.class_id = c.id AND cm.role = 'student'
  JOIN users u ON u.id = cm.user_id
  WHERE c.code = upper(p_class_code) AND cm.username = lower(p_username)
$$;

CREATE FUNCTION session_create(p_user uuid, p_org uuid, p_token_hash bytea, p_ttl interval)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sid uuid;
BEGIN
  IF p_org IS NOT NULL AND NOT EXISTS (SELECT 1 FROM memberships WHERE user_id = p_user AND org_id = p_org) THEN
    RAISE EXCEPTION 'not a member of organization' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO app_private.sessions (user_id, org_id, token_hash, expires_at)
  VALUES (p_user, p_org, p_token_hash, now() + p_ttl) RETURNING id INTO sid;
  RETURN sid;
END $$;

CREATE FUNCTION session_resolve(p_token_hash bytea)
RETURNS TABLE (session_id uuid, user_id uuid, org_id uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE app_private.sessions s SET last_seen_at = now()
  FROM users u
  WHERE s.token_hash = p_token_hash AND s.expires_at > now() AND u.id = s.user_id AND u.disabled_at IS NULL
  RETURNING s.id, s.user_id, s.org_id
$$;

CREATE FUNCTION session_set_org(p_token_hash bytea, p_org uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH u AS (
    UPDATE app_private.sessions s SET org_id = p_org
    WHERE s.token_hash = p_token_hash AND s.expires_at > now()
      AND (EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = s.user_id AND m.org_id = p_org)
        OR EXISTS (SELECT 1 FROM platform_roles p WHERE p.user_id = s.user_id AND p.role = 'super_admin'))
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u)
$$;

CREATE FUNCTION session_delete(p_token_hash bytea) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM app_private.sessions WHERE token_hash = p_token_hash
$$;

-- Revokes every session of a user (password reset by teacher, account disabled).
CREATE FUNCTION session_revoke_user(p_user uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM app_private.sessions WHERE user_id = p_user
    AND (p_user = app_user_id() OR app_has_org_role(ARRAY['org_admin','teacher']))
$$;

------------------------------------------------------------------------------
-- Grants
------------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO exetat_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO exetat_app;
REVOKE UPDATE, DELETE ON audit_log FROM exetat_app;               -- append-only
REVOKE INSERT, UPDATE, DELETE ON platform_roles FROM exetat_app;  -- managed by ops scripts only
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO exetat_app;
REVOKE ALL ON SCHEMA app_private FROM exetat_app;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO exetat_app;

------------------------------------------------------------------------------
-- Enable RLS everywhere in public (a test asserts no table is left without it)
------------------------------------------------------------------------------
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- Organizations: your memberships, your active org, or super admin.
CREATE POLICY org_read ON organizations FOR SELECT USING (
  id = (SELECT app_org_id()) OR (SELECT app_is_staff(ARRAY['super_admin']))
  OR id IN (SELECT org_id FROM memberships WHERE user_id = (SELECT app_user_id())));
CREATE POLICY org_admin_update ON organizations FOR UPDATE
  USING (id = (SELECT app_org_id()) AND (SELECT app_has_org_role(ARRAY['org_admin'])));
CREATE POLICY org_super_write ON organizations FOR ALL
  USING ((SELECT app_is_staff(ARRAY['super_admin']))) WITH CHECK ((SELECT app_is_staff(ARRAY['super_admin'])));

-- Users: yourself, or members of your active org.
CREATE POLICY users_read ON users FOR SELECT USING (
  id = (SELECT app_user_id()) OR (SELECT app_is_staff(ARRAY['super_admin']))
  OR EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id AND m.org_id = (SELECT app_org_id())));
CREATE POLICY users_insert ON users FOR INSERT WITH CHECK (
  (SELECT app_has_org_role(ARRAY['org_admin','teacher'])));
CREATE POLICY users_update ON users FOR UPDATE USING (
  id = (SELECT app_user_id())
  OR ((SELECT app_has_org_role(ARRAY['org_admin','teacher']))
      AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id AND m.org_id = (SELECT app_org_id()))));

CREATE POLICY platform_roles_read ON platform_roles FOR SELECT USING (
  user_id = (SELECT app_user_id()) OR (SELECT app_is_staff(ARRAY['super_admin'])));

CREATE POLICY memberships_read ON memberships FOR SELECT USING (
  user_id = (SELECT app_user_id()) OR org_id = (SELECT app_org_id()));
CREATE POLICY memberships_write ON memberships FOR ALL
  USING (org_id = (SELECT app_org_id()) AND (SELECT app_has_org_role(ARRAY['org_admin','teacher'])))
  WITH CHECK (org_id = (SELECT app_org_id()) AND (SELECT app_has_org_role(ARRAY['org_admin','teacher'])));

-- Curriculum & blueprints: global, readable by every signed-in user, edited by super admins.
CREATE POLICY cur_read ON curriculum_nodes FOR SELECT USING ((SELECT app_user_id()) IS NOT NULL);
CREATE POLICY cur_write ON curriculum_nodes FOR ALL USING ((SELECT app_is_staff(ARRAY['super_admin']))) WITH CHECK ((SELECT app_is_staff(ARRAY['super_admin'])));
CREATE POLICY ts_read ON track_subjects FOR SELECT USING ((SELECT app_user_id()) IS NOT NULL);
CREATE POLICY ts_write ON track_subjects FOR ALL USING ((SELECT app_is_staff(ARRAY['super_admin']))) WITH CHECK ((SELECT app_is_staff(ARRAY['super_admin'])));
CREATE POLICY bp_read ON exam_blueprints FOR SELECT USING ((SELECT app_user_id()) IS NOT NULL);
CREATE POLICY bp_write ON exam_blueprints FOR ALL USING ((SELECT app_is_staff(ARRAY['super_admin']))) WITH CHECK ((SELECT app_is_staff(ARRAY['super_admin'])));

-- Global-or-tenant content tables: read global + own org; write global only as content staff,
-- write org-private only as teacher/org admin of that org.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['questions','question_groups','question_objectives','resources','resource_objectives','assets','review_comments'] LOOP
    EXECUTE format($p$
      CREATE POLICY %1$s_read ON %1$I FOR SELECT USING (
        (org_id IS NULL AND (SELECT app_user_id()) IS NOT NULL) OR org_id = (SELECT app_org_id()));
      CREATE POLICY %1$s_write ON %1$I FOR ALL
        USING ((org_id IS NULL AND (SELECT app_is_staff())) OR (org_id = (SELECT app_org_id()) AND (SELECT app_has_org_role(ARRAY['org_admin','teacher']))))
        WITH CHECK ((org_id IS NULL AND (SELECT app_is_staff())) OR (org_id = (SELECT app_org_id()) AND (SELECT app_has_org_role(ARRAY['org_admin','teacher']))));
    $p$, t);
  END LOOP;
END $$;

-- Question versions: drafts and in-review items are visible only to content staff / teachers.
CREATE POLICY qv_read ON question_versions FOR SELECT USING (
  ((org_id IS NULL AND (SELECT app_user_id()) IS NOT NULL) OR org_id = (SELECT app_org_id()))
  AND (status IN ('PUBLISHED','RETIRED','SUPERSEDED')
       OR (org_id IS NULL AND (SELECT app_is_staff()))
       OR (org_id IS NOT NULL AND (SELECT app_has_org_role(ARRAY['org_admin','teacher'])))));
CREATE POLICY qv_write ON question_versions FOR ALL
  USING ((org_id IS NULL AND (SELECT app_is_staff())) OR (org_id = (SELECT app_org_id()) AND (SELECT app_has_org_role(ARRAY['org_admin','teacher']))))
  WITH CHECK ((org_id IS NULL AND (SELECT app_is_staff())) OR (org_id = (SELECT app_org_id()) AND (SELECT app_has_org_role(ARRAY['org_admin','teacher']))));

-- Strictly tenant-scoped tables.
CREATE POLICY classes_rw ON classes FOR ALL USING (org_id = (SELECT app_org_id())) WITH CHECK (org_id = (SELECT app_org_id()));
CREATE POLICY class_members_rw ON class_members FOR ALL USING (org_id = (SELECT app_org_id())) WITH CHECK (org_id = (SELECT app_org_id()));
CREATE POLICY reports_rw ON question_reports FOR ALL USING (org_id = (SELECT app_org_id())) WITH CHECK (org_id = (SELECT app_org_id()));

-- Attempts/responses: students see only their own; teachers/admins see their org's.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['attempts','responses'] LOOP
    EXECUTE format($p$
      CREATE POLICY %1$s_read ON %1$I FOR SELECT USING (org_id = (SELECT app_org_id())
        AND (user_id = (SELECT app_user_id()) OR (SELECT app_has_org_role(ARRAY['org_admin','teacher']))));
      CREATE POLICY %1$s_insert ON %1$I FOR INSERT WITH CHECK (org_id = (SELECT app_org_id()) AND user_id = (SELECT app_user_id()));
      CREATE POLICY %1$s_update ON %1$I FOR UPDATE USING (org_id = (SELECT app_org_id())
        AND (user_id = (SELECT app_user_id()) OR (SELECT app_has_org_role(ARRAY['org_admin','teacher']))));
    $p$, t);
  END LOOP;
END $$;

CREATE POLICY audit_insert ON audit_log FOR INSERT WITH CHECK (
  actor_id = (SELECT app_user_id()) AND (org_id IS NULL OR org_id = (SELECT app_org_id())));
CREATE POLICY audit_read ON audit_log FOR SELECT USING (
  (org_id = (SELECT app_org_id()) AND (SELECT app_has_org_role(ARRAY['org_admin']))) OR (SELECT app_is_staff(ARRAY['super_admin'])));
