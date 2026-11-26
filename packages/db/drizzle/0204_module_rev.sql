CREATE FUNCTION rev_project_module() RETURNS trigger AS $$
DECLARE
  r project_module%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM bump_rev('board:' || r.project_id, r.project_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER project_module_rev AFTER INSERT OR UPDATE OR DELETE ON project_module FOR EACH ROW EXECUTE FUNCTION rev_project_module();
