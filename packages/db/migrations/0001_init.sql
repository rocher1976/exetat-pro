-- EXETAT initial schema.
-- Tenant isolation is enforced by PostgreSQL Row-Level Security (docs/adr/0002-tenant-isolation-rls.md).
-- The API connects as `exetat_app`, which owns nothing and therefore can never bypass RLS.
-- Each request runs in a transaction that sets `app.user_id` and `app.org_id` via set_config(..., true).

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE SCHEMA IF NOT EXISTS app_private;  -- SECURITY DEFINER helpers live here
REVOKE ALL ON SCHEMA app_private FROM PUBLIC;

------------------------------------------------------------------------------
-- Identity & tenancy
------------------------------------------------------------------------------
CREATE TABLE organizations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL CHECK (length(name) BETWEEN 2 AND 200),
  slug             text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  kind             text NOT NULL CHECK (kind IN ('school', 'network', 'training_centre')),
  country          char(2) NOT NULL DEFAULT 'CD',
  default_locale   text NOT NULL DEFAULT 'fr',
  settings         jsonb NOT NULL DEFAULT '{}'::jsonb,   -- e.g. {"leaderboards": false}
  licence_seats    integer NOT NULL DEFAULT 0 CHECK (licence_seats >= 0),
  licence_expires_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          citext UNIQUE,                         -- students may have none
  display_name   text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  locale         text NOT NULL DEFAULT 'fr',
  password_hash  text,                                  -- argon2id
  is_minor       boolean NOT NULL DEFAULT true,         -- safe default: treat as minor
  must_change_password boolean NOT NULL DEFAULT false,
  disabled_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Global (non-tenant) roles: super admin, content author, content reviewer.
CREATE TABLE platform_roles (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('super_admin', 'content_author', 'content_reviewer')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE memberships (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('org_admin', 'teacher', 'student', 'parent')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id, role)
);
CREATE INDEX ON memberships (user_id);

------------------------------------------------------------------------------
-- Curriculum (global, versioned tree) — docs/adr/0003-curriculum-model.md
------------------------------------------------------------------------------
CREATE TABLE curriculum_nodes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  framework_id   uuid REFERENCES curriculum_nodes(id) ON DELETE CASCADE,  -- NULL only for the framework root
  parent_id      uuid REFERENCES curriculum_nodes(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('framework', 'level', 'track', 'subject', 'unit', 'topic', 'objective')),
  code           text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$'),
  title          jsonb NOT NULL CHECK (title ? 'fr'),   -- i18n: {"fr": "...", "en": "..."}
  description    jsonb NOT NULL DEFAULT '{}'::jsonb,
  position       integer NOT NULL DEFAULT 0,
  level_id       uuid REFERENCES curriculum_nodes(id),  -- for units/topics/objectives: which grade
  effective_from date NOT NULL DEFAULT CURRENT_DATE,
  effective_to   date,
  meta           jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_sample      boolean NOT NULL DEFAULT false,        -- [SAMPLE] seed data
  CHECK ((kind = 'framework') = (framework_id IS NULL)),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
CREATE UNIQUE INDEX curriculum_code_root ON curriculum_nodes (code) WHERE framework_id IS NULL;
CREATE UNIQUE INDEX curriculum_code_in_fw ON curriculum_nodes (framework_id, code) WHERE framework_id IS NOT NULL;
CREATE INDEX ON curriculum_nodes (parent_id, position);

-- Subjects are shared across tracks with a per-track coefficient.
CREATE TABLE track_subjects (
  track_id     uuid NOT NULL REFERENCES curriculum_nodes(id) ON DELETE CASCADE,
  subject_id   uuid NOT NULL REFERENCES curriculum_nodes(id) ON DELETE CASCADE,
  level_id     uuid REFERENCES curriculum_nodes(id) ON DELETE CASCADE,
  coefficient  numeric(5,2) NOT NULL DEFAULT 1 CHECK (coefficient > 0),
  weekly_hours numeric(4,1),
  PRIMARY KEY (track_id, subject_id)
);

CREATE TABLE exam_blueprints (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  framework_id     uuid NOT NULL REFERENCES curriculum_nodes(id),
  track_id         uuid NOT NULL REFERENCES curriculum_nodes(id),
  year             integer NOT NULL CHECK (year BETWEEN 1960 AND 2100),
  name             jsonb NOT NULL CHECK (name ? 'fr'),
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  -- [{"subjectId": uuid, "itemCount": int, "pointsPerItem": num, "objectiveIds": [uuid]?}]
  sections         jsonb NOT NULL,
  scoring          jsonb NOT NULL DEFAULT '{"wrongPenalty": 0}'::jsonb,
  is_sample        boolean NOT NULL DEFAULT false,
  UNIQUE (track_id, year)
);

------------------------------------------------------------------------------
-- Assets
------------------------------------------------------------------------------
CREATE TABLE assets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid REFERENCES organizations(id) ON DELETE CASCADE,  -- NULL = global
  owner_id    uuid REFERENCES users(id),
  kind        text NOT NULL CHECK (kind IN ('image', 'svg', 'drawing_source', 'audio', 'pdf', 'video', 'other')),
  mime        text NOT NULL,
  bytes       bigint NOT NULL CHECK (bytes >= 0),
  sha256      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_key text NOT NULL UNIQUE,
  variants    jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{"w":320,"fmt":"webp","key":"..."}]
  licence     text,
  source      text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON assets (sha256);

------------------------------------------------------------------------------
-- Question bank — docs/adr/0005-question-type-registry.md, 0006-question-versioning.md
------------------------------------------------------------------------------
CREATE TABLE question_groups (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid REFERENCES organizations(id) ON DELETE CASCADE,
  title      text,
  stimulus   jsonb NOT NULL,       -- rich Doc shared by the sub-questions
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE questions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id               uuid REFERENCES organizations(id) ON DELETE CASCADE,  -- NULL = global bank
  group_id             uuid REFERENCES question_groups(id) ON DELETE SET NULL,
  group_position       integer,
  published_version_id uuid,       -- FK added below
  created_by           uuid REFERENCES users(id),
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE question_versions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id   uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  org_id        uuid REFERENCES organizations(id) ON DELETE CASCADE,  -- denormalized from questions for RLS
  version_no    integer NOT NULL CHECK (version_no > 0),
  status        text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'RETIRED', 'SUPERSEDED')),
  type          text NOT NULL,
  stem          jsonb NOT NULL,
  config        jsonb NOT NULL,
  explanation   jsonb,
  points        numeric(6,2) NOT NULL DEFAULT 1 CHECK (points > 0),
  difficulty    smallint CHECK (difficulty BETWEEN 1 AND 5),
  bloom         text CHECK (bloom IN ('remember', 'understand', 'apply', 'analyze', 'evaluate', 'create')),
  est_seconds   integer CHECK (est_seconds > 0),
  language      text NOT NULL DEFAULT 'fr',
  tags          text[] NOT NULL DEFAULT '{}',
  -- {"kind":"OFFICIAL_EXETAT","year":2019,"session":"...","trackCode":"...","itemNo":12} | {"kind":"AUTHORED"} | ...
  source        jsonb NOT NULL DEFAULT '{"kind":"AUTHORED"}'::jsonb
                CHECK (source->>'kind' IN ('OFFICIAL_EXETAT', 'AUTHORED', 'IMPORTED', 'ORG_PRIVATE')),
  licence       text,
  practice_allowed boolean NOT NULL DEFAULT true,  -- false = held back for secure exams
  is_sample     boolean NOT NULL DEFAULT false,
  plain_text    text NOT NULL DEFAULT '',          -- search / near-duplicate detection
  content_hash  text NOT NULL,                     -- exact duplicate detection
  author_id     uuid REFERENCES users(id),
  submitted_at  timestamptz,
  reviewed_by   uuid REFERENCES users(id),
  reviewed_at   timestamptz,
  published_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question_id, version_no),
  CHECK (reviewed_by IS NULL OR reviewed_by IS DISTINCT FROM author_id)  -- no self-approval, ever
);
CREATE INDEX ON question_versions (status, type);
CREATE INDEX ON question_versions (content_hash);
CREATE INDEX question_versions_trgm ON question_versions USING gin (plain_text gin_trgm_ops);
-- At most one live published version per question.
CREATE UNIQUE INDEX one_published_per_question ON question_versions (question_id) WHERE status = 'PUBLISHED';

ALTER TABLE questions ADD CONSTRAINT questions_published_fk
  FOREIGN KEY (published_version_id) REFERENCES question_versions(id) DEFERRABLE INITIALLY DEFERRED;

-- Immutability: once a version leaves DRAFT, its content can never change. Only lifecycle columns move.
CREATE FUNCTION app_private.protect_question_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'DRAFT' AND (
       NEW.stem IS DISTINCT FROM OLD.stem OR NEW.config IS DISTINCT FROM OLD.config
    OR NEW.explanation IS DISTINCT FROM OLD.explanation OR NEW.type IS DISTINCT FROM OLD.type
    OR NEW.points IS DISTINCT FROM OLD.points OR NEW.question_id IS DISTINCT FROM OLD.question_id
    OR NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.version_no IS DISTINCT FROM OLD.version_no) THEN
    RAISE EXCEPTION 'question version % is immutable (status %)', OLD.id, OLD.status USING ERRCODE = 'check_violation';
  END IF;
  -- Allowed transitions only.
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'DRAFT' AND NEW.status = 'IN_REVIEW')
    OR (OLD.status = 'IN_REVIEW' AND NEW.status IN ('DRAFT', 'PUBLISHED'))
    OR (OLD.status = 'PUBLISHED' AND NEW.status IN ('RETIRED', 'SUPERSEDED'))) THEN
    RAISE EXCEPTION 'invalid status transition % -> %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'PUBLISHED' AND OLD.status <> 'PUBLISHED' AND NEW.reviewed_by IS NULL THEN
    RAISE EXCEPTION 'publishing requires a reviewer' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER question_versions_immutable BEFORE UPDATE ON question_versions
  FOR EACH ROW EXECUTE FUNCTION app_private.protect_question_version();

CREATE TABLE question_objectives (
  version_id   uuid NOT NULL REFERENCES question_versions(id) ON DELETE CASCADE,
  objective_id uuid NOT NULL REFERENCES curriculum_nodes(id),
  org_id       uuid,  -- denormalized for RLS
  weight       numeric(4,3) NOT NULL DEFAULT 1 CHECK (weight > 0 AND weight <= 1),
  is_primary   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (version_id, objective_id)
);
CREATE INDEX ON question_objectives (objective_id);

CREATE TABLE review_comments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES question_versions(id) ON DELETE CASCADE,
  org_id     uuid,
  author_id  uuid NOT NULL REFERENCES users(id),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE question_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id  uuid NOT NULL REFERENCES question_versions(id),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,  -- reporter's org
  reporter_id uuid NOT NULL REFERENCES users(id),
  reason      text NOT NULL CHECK (reason IN ('wrong_answer', 'typo', 'unclear', 'rendering', 'other')),
  body        text CHECK (length(body) <= 2000),
  status      text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'TRIAGED', 'RESOLVED', 'REJECTED')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

------------------------------------------------------------------------------
-- Learning resources ("Revoir cette notion")
------------------------------------------------------------------------------
CREATE TABLE resources (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid REFERENCES organizations(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('lesson', 'worked_example', 'video', 'pdf', 'link')),
  title      jsonb NOT NULL CHECK (title ? 'fr'),
  body       jsonb,                                 -- rich Doc
  url        text CHECK (url IS NULL OR url ~ '^https://'),
  asset_id   uuid REFERENCES assets(id),
  language   text NOT NULL DEFAULT 'fr',
  status     text NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('DRAFT', 'PUBLISHED', 'RETIRED')),
  approx_bytes integer,                              -- data-cost hint shown to students
  is_sample  boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE resource_objectives (
  resource_id  uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  objective_id uuid NOT NULL REFERENCES curriculum_nodes(id),
  org_id       uuid,
  PRIMARY KEY (resource_id, objective_id)
);
CREATE INDEX ON resource_objectives (objective_id);

------------------------------------------------------------------------------
-- Classes & student sign-in
------------------------------------------------------------------------------
CREATE TABLE classes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  code          text NOT NULL UNIQUE CHECK (code ~ '^[A-Z2-9]{6}$'),   -- unambiguous alphabet, used at login
  academic_year text NOT NULL,
  level_id      uuid REFERENCES curriculum_nodes(id),
  track_id      uuid REFERENCES curriculum_nodes(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE class_members (
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role     text NOT NULL CHECK (role IN ('teacher', 'student')),
  username text CHECK (username ~ '^[a-z0-9._-]{2,32}$'),               -- students sign in with class code + username
  PRIMARY KEY (class_id, user_id),
  UNIQUE (class_id, username)
);
CREATE INDEX ON class_members (user_id);

------------------------------------------------------------------------------
-- Attempts & responses
------------------------------------------------------------------------------
CREATE TABLE attempts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id),
  mode         text NOT NULL CHECK (mode IN ('practice', 'mock', 'assignment')),
  blueprint_id uuid REFERENCES exam_blueprints(id),
  filter       jsonb NOT NULL DEFAULT '{}'::jsonb,
  seed         text NOT NULL DEFAULT encode(gen_random_bytes(8), 'hex'),
  started_at   timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  score        numeric(8,2),
  max_score    numeric(8,2)
);
CREATE INDEX ON attempts (org_id, user_id, started_at DESC);

CREATE TABLE responses (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id          uuid NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  org_id              uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id             uuid NOT NULL REFERENCES users(id),
  question_version_id uuid NOT NULL REFERENCES question_versions(id),   -- exact version answered
  client_id           uuid NOT NULL,                                    -- idempotency key for offline sync
  response            jsonb NOT NULL,
  fraction            numeric(5,4) NOT NULL CHECK (fraction BETWEEN 0 AND 1),
  points_awarded      numeric(6,2) NOT NULL,
  correct             boolean NOT NULL,
  needs_grading       boolean NOT NULL DEFAULT false,
  time_spent_ms       integer CHECK (time_spent_ms >= 0),
  answered_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, client_id)
);
CREATE INDEX ON responses (question_version_id);
CREATE INDEX ON responses (org_id, user_id, answered_at DESC);

------------------------------------------------------------------------------
-- Audit log (append-only)
------------------------------------------------------------------------------
CREATE TABLE audit_log (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id    uuid,
  actor_id  uuid,
  action    text NOT NULL,
  entity    text NOT NULL,
  entity_id uuid,
  data      jsonb NOT NULL DEFAULT '{}'::jsonb,
  at        timestamptz NOT NULL DEFAULT now()
);

------------------------------------------------------------------------------
-- Sessions — never exposed to the app role directly; only through definer functions.
------------------------------------------------------------------------------
CREATE TABLE app_private.sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash   bytea NOT NULL UNIQUE,      -- sha256 of the opaque token; the token itself is never stored
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id       uuid REFERENCES organizations(id) ON DELETE CASCADE,  -- active organization
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX ON app_private.sessions (user_id);
