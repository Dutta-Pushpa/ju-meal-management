-- Add the optional department field required by teacher profiles and dashboards.
ALTER TABLE users ADD COLUMN department text;
