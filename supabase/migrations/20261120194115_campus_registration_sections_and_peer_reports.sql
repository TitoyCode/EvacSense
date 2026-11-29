begin;
set local lock_timeout = '5s';

alter table evac.people
  add column if not exists registration_verified boolean not null default false,
  add column if not exists teacher_sections jsonb not null default '[]';

alter table evac.drills
  add column if not exists section_rosters jsonb;

alter table evac.roll_call
  add column if not exists peer_reported_at timestamptz,
  add column if not exists peer_reported_by text,
  add column if not exists peer_report_point_id text,
  add column if not exists peer_report_point text;

commit;
