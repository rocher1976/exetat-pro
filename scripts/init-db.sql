-- Creates the two roles used by EXETAT. Run once as a superuser.
-- exetat_owner owns the schema and runs migrations.
-- exetat_app is what the API uses; it does NOT own tables, so RLS always applies to it.
CREATE ROLE exetat_owner LOGIN PASSWORD 'exetat_owner';
CREATE ROLE exetat_app LOGIN PASSWORD 'exetat_app' NOBYPASSRLS;
CREATE DATABASE exetat OWNER exetat_owner;
CREATE DATABASE exetat_test OWNER exetat_owner;
