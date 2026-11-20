begin;

create schema if not exists evac;
revoke all on schema evac from public;

create table if not exists evac.campuses (
  id text primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(id) between 1 and 40),
  name text not null check (length(name) between 1 and 100),
  domains text[] not null check (cardinality(domains) between 1 and 8),
  created_at timestamptz not null default now()
);

alter table evac.campuses add column if not exists map_directory jsonb;

create table if not exists evac.people (
  campus_id text not null references evac.campuses(id),
  id text not null,
  name text not null,
  email text not null check (email = lower(email)),
  role text not null check (role in ('Admin', 'Drill Coordinator', 'Teacher', 'Student')),
  status text not null check (status in ('active', 'Pending Approval', 'Rejected', 'locked')),
  google_subject text,
  rejection_reason text,
  created_at timestamptz not null default now(),
  primary key (campus_id, id),
  unique (campus_id, email),
  unique (campus_id, google_subject)
);
create index if not exists people_pending on evac.people (campus_id, created_at) where status = 'Pending Approval';

alter table evac.people
  add column if not exists password_hash text,
  add column if not exists face_photo text,
  add column if not exists session_version integer not null default 0,
  add column if not exists login_attempts smallint not null default 0,
  add column if not exists login_window_ends timestamptz;

create table if not exists evac.login_challenges (
  digest text primary key,
  campus_id text not null,
  expires_at timestamptz not null
);
create index if not exists login_challenge_expiry on evac.login_challenges (expires_at);
alter table evac.login_challenges add column if not exists factor jsonb;

create table if not exists evac.platform_authenticators (
  email text primary key,
  google_subject text not null unique,
  secret text not null,
  last_step bigint not null,
  recovery_hashes text[] not null
);

create table if not exists evac.auth_limits (
  bucket text primary key,
  attempts integer not null check (attempts > 0),
  expires_at timestamptz not null
);
create index if not exists auth_limit_expiry on evac.auth_limits (expires_at);

create table if not exists evac.map_records (
  campus_id text not null references evac.campuses(id),
  kind text not null check (kind in ('node', 'edge', 'floor', 'radio', 'plan')),
  id text not null,
  data jsonb not null,
  primary key (campus_id, kind, id)
);

create table if not exists evac.plan_chunks (
  campus_id text not null references evac.campuses(id),
  uploader text not null,
  id uuid not null,
  chunk smallint not null check (chunk between 0 and 31),
  content text not null check (length(content) between 4 and 600000),
  expires_at timestamptz,
  primary key (campus_id, id, chunk)
);
create index if not exists plan_chunk_expiry on evac.plan_chunks (expires_at) where expires_at is not null;

create table if not exists evac.drills (
  campus_id text not null references evac.campuses(id),
  id bigint generated always as identity,
  name text not null,
  activated_at timestamptz not null default now(),
  ended_at timestamptz,
  primary key (campus_id, id)
);
create unique index if not exists one_active_drill on evac.drills (campus_id) where ended_at is null;

create table if not exists evac.roll_call (
  campus_id text not null,
  drill_id bigint not null,
  person_id text not null,
  room_id text,
  detection_method text,
  observed_at timestamptz,
  checked_in_at timestamptz,
  checked_in_by text,
  clearance_requested_by text,
  distress_at timestamptz,
  distress_location text,
  primary key (campus_id, drill_id, person_id),
  foreign key (campus_id, drill_id) references evac.drills(campus_id, id),
  foreign key (campus_id, person_id) references evac.people(campus_id, id)
);

alter table evac.campuses enable row level security;
alter table evac.people enable row level security;
alter table evac.login_challenges enable row level security;
alter table evac.platform_authenticators enable row level security;
alter table evac.auth_limits enable row level security;
alter table evac.map_records enable row level security;
alter table evac.plan_chunks enable row level security;
alter table evac.drills enable row level security;
alter table evac.roll_call enable row level security;

commit;
