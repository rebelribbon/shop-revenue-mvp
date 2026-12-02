-- Owner-authorized inspection settings need only this column privilege.
-- Tenant RLS and the server owner check remain in effect; no table-wide UPDATE.
GRANT UPDATE (inspection_media_requirements) ON app.business TO app_user;
