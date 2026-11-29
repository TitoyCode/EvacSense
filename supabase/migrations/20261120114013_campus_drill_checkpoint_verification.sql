begin;

set local lock_timeout = '5s';

alter table evac.people add column if not exists teacher_class_ids text[] not null default '{}';

alter table evac.roll_call
  add column if not exists checkpoint_id text,
  add column if not exists checkpoint_name text,
  add column if not exists checkpoint_verified_by text,
  add column if not exists checkpoint_verified_at timestamptz;

commit;
