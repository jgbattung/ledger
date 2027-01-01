-- Local stack only: `db push` does not send this file without --include-seed.
-- A synthetic owner ID, which tests/cloud/accounts.ts creates. Hosted projects
-- set their own owner by hand (docs/cloud-backup.md).
insert into private.backup_owner (user_id) values ('11111111-1111-4111-8111-111111111111');
