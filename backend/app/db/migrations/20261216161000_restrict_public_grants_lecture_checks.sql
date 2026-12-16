SET LOCAL lock_timeout = '5s';
-- Only the backend (table owner) reads these tables. Supabase's public Data API
-- roles had full rights on the two tables created without an explicit REVOKE,
-- and TRUNCATE is not limited by RLS.
REVOKE ALL ON book_previews, tts_providers FROM PUBLIC;
DO $$ DECLARE role_name text; BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
    EXECUTE format('REVOKE ALL ON book_previews, tts_providers FROM %I', role_name);
    -- Tables, sequences and functions created later by this role start private too.
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', role_name);
  END LOOP;
END $$;

-- Every writer sets the owner; recordings made outside a book keep voice_mode NULL.
ALTER TABLE generated_lectures ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE generated_lectures ADD CONSTRAINT generated_lectures_voice_mode_check
  CHECK (voice_mode IS NULL OR voice_mode IN ('standard','clone'));
