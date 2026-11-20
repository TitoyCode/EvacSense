begin;

create role evacsense_runtime nologin;

grant usage on schema evac to evacsense_runtime;
grant select, insert, update on all tables in schema evac to evacsense_runtime;
grant delete on evac.login_challenges, evac.auth_limits, evac.map_records, evac.plan_chunks to evacsense_runtime;
grant usage on sequence evac.drills_id_seq to evacsense_runtime;

-- The Vercel API checks campus membership and roles before querying these tables.
create policy runtime_access on evac.campuses to evacsense_runtime using (true) with check (true);
create policy runtime_access on evac.people to evacsense_runtime using (true) with check (true);
create policy runtime_access on evac.login_challenges to evacsense_runtime using (true) with check (true);
create policy runtime_access on evac.platform_authenticators to evacsense_runtime using (true) with check (true);
create policy runtime_access on evac.auth_limits to evacsense_runtime using (true) with check (true);
create policy runtime_access on evac.map_records to evacsense_runtime using (true) with check (true);
create policy runtime_access on evac.plan_chunks to evacsense_runtime using (true) with check (true);
create policy runtime_access on evac.drills to evacsense_runtime using (true) with check (true);
create policy runtime_access on evac.roll_call to evacsense_runtime using (true) with check (true);

commit;
