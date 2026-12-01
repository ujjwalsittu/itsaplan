-- A board card shows only the review and failing-check flags, so a development row moves
-- the board only when a change can turn one of them; every change moves the issue.
CREATE OR REPLACE FUNCTION rev_issue_development_check() RETURNS trigger AS $$
DECLARE
	link_id integer;
	target_id integer;
	p integer;
	i integer;
	board boolean;
BEGIN
	IF TG_OP = 'DELETE' THEN link_id := OLD.development_link_id; ELSE link_id := NEW.development_link_id; END IF;
	SELECT l.issue_id, s.project_id, s.initiative_id INTO target_id, p, i
	FROM issue_development_link l JOIN issue s ON s.id = l.issue_id
	WHERE l.id = link_id;
	IF p IS NULL THEN RETURN NULL; END IF;
	IF TG_OP = 'INSERT' THEN board := NEW.status = 'failed';
	ELSIF TG_OP = 'DELETE' THEN board := OLD.status = 'failed';
	ELSE board := (OLD.status = 'failed') IS DISTINCT FROM (NEW.status = 'failed')
		OR (NEW.status = 'failed' AND OLD.head_sha IS DISTINCT FROM NEW.head_sha);
	END IF;
	IF board THEN PERFORM bump_rev('board:' || p, p); END IF;
	PERFORM bump_rev('issue:' || target_id, p);
	IF i IS NOT NULL THEN PERFORM bump_rev('initiative:' || i, p); END IF;
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE OR REPLACE FUNCTION rev_issue_development_link() RETURNS trigger AS $$
DECLARE
	target_id integer;
	p integer;
	i integer;
	board boolean;
BEGIN
	IF TG_OP = 'DELETE' THEN target_id := OLD.issue_id; ELSE target_id := NEW.issue_id; END IF;
	SELECT project_id, initiative_id INTO p, i FROM issue WHERE id = target_id;
	IF p IS NULL THEN RETURN NULL; END IF;
	board := TG_OP <> 'UPDATE'
		OR OLD.issue_id IS DISTINCT FROM NEW.issue_id
		OR OLD.kind IS DISTINCT FROM NEW.kind
		OR OLD.state IS DISTINCT FROM NEW.state
		OR OLD.review_state IS DISTINCT FROM NEW.review_state
		OR OLD.head_sha IS DISTINCT FROM NEW.head_sha
		OR (OLD.pipeline_status = 'failed') IS DISTINCT FROM (NEW.pipeline_status = 'failed');
	IF board THEN PERFORM bump_rev('board:' || p, p); END IF;
	PERFORM bump_rev('issue:' || target_id, p);
	IF i IS NOT NULL THEN PERFORM bump_rev('initiative:' || i, p); END IF;
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER issue_development_link_rev ON issue_development_link;--> statement-breakpoint
CREATE TRIGGER issue_development_link_rev AFTER INSERT OR UPDATE OR DELETE ON issue_development_link
	FOR EACH ROW EXECUTE FUNCTION rev_issue_development_link();
