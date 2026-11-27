UPDATE project_template
SET snapshot = jsonb_set(
  snapshot || '{"milestones": [], "modules": []}'::jsonb,
  '{flags}',
  (snapshot -> 'flags') || '{"milestonesEnabled": true, "modulesEnabled": true}'::jsonb
)
WHERE NOT snapshot ? 'milestones';
