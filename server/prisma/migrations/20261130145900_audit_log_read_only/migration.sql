-- FR-ADM-02: nobody can change or delete audit entries, not even the application's own database user.
-- (Defence in depth; the API has no write routes either.) Inserting and reading still work.
CREATE OR REPLACE FUNCTION audit_log_entry_read_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'permission denied for table audit_log_entry' USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_entry_no_update_delete
  BEFORE UPDATE OR DELETE ON "audit_log_entry"
  FOR EACH ROW EXECUTE FUNCTION audit_log_entry_read_only();

CREATE TRIGGER audit_log_entry_no_truncate
  BEFORE TRUNCATE ON "audit_log_entry"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_entry_read_only();
