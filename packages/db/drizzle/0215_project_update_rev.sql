CREATE FUNCTION rev_project_update() RETURNS trigger AS $$
DECLARE
  r project_update%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  PERFORM bump_rev('board:' || r.project_id, r.project_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER project_update_rev AFTER INSERT OR UPDATE OR DELETE ON project_update FOR EACH ROW EXECUTE FUNCTION rev_project_update();
