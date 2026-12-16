-- Fixture de las pruebas de Alertas Regionales (v1.21.0): se incluye con \i DENTRO de una transacción abierta.
-- Parte de fixture71.sql (admin, integ, secreg, comun, cargaS1, jefe, inv1, invr, sinrol...) y suma:
--   coord     Coordinador Regional de la Regional R (coordinador_regional)
--   coord2    Coordinador Regional de la otra Regional (R2)
--   deleg     persona de la Regional R que el coordinador autoriza como delegado (secretario_regional)
--   deleg2    otra persona de la Regional R, nunca autorizada
--   rec3      usuario de carga de S3 (otra Regional)
--   admin2    segundo informatica_r4
-- Cuarteles: S1 (Villa del Rosario: comun, cargaS1), S2 (Río Segundo: jefe), S3 (otra Regional: rec3).
-- Móviles: S1 M-1 (3000 L) y M-2 (5000 L) operativos y M-3 en mantenimiento; S2 B-1 (4000 L); S3 X-1.
\i fixture71.sql

create or replace function pg_temp.names124() returns text[] language sql as $$
  select array['coord','coord2','deleg','deleg2','rec3','admin2']
$$;

insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000005' || lpad(i::text, 2, '0'))::uuid, lower(n) || '@x'
from unnest(pg_temp.names124()) with ordinality as u(n, i);

insert into profiles (id, auth_user_id, full_name, email, region_id, station_id)
select ('10000000-0000-0000-0000-0000000005' || lpad(i::text, 2, '0'))::uuid,
       ('00000000-0000-0000-0000-0000000005' || lpad(i::text, 2, '0'))::uuid,
       n, lower(n) || '@x',
       case when n in ('coord','deleg','deleg2') then (select id from regions where id <> 'eeee0000-0000-4000-8000-000000000002' order by name limit 1)
            when n = 'coord2' then 'eeee0000-0000-4000-8000-000000000002'::uuid
            else null end,
       case when n = 'rec3' then 'aaaa0000-0000-4000-8000-000000000003'::uuid else null end
from unnest(pg_temp.names124()) with ordinality as u(n, i);

alter table user_roles disable trigger trg_protect_super_admin_user_roles;
insert into user_roles (profile_id, role) values
  (t.prof('coord'), 'coordinador_regional'),
  (t.prof('coord2'), 'coordinador_regional'),
  (t.prof('deleg'), 'secretario_regional'),
  (t.prof('deleg2'), 'secretario_regional'),
  (t.prof('rec3'), 'usuario_carga_cuartel'),
  (t.prof('admin2'), 'informatica_r4');
alter table user_roles enable trigger trg_protect_super_admin_user_roles;

insert into vehicles (id, station_id, internal_code, vehicle_type, status, water_capacity_liters, crew_capacity) values
  ('b0000000-0000-4000-8000-000000000001', 'aaaa0000-0000-4000-8000-000000000001', 'M-1', 'Autobomba', 'operativo', 3000, 6),
  ('b0000000-0000-4000-8000-000000000002', 'aaaa0000-0000-4000-8000-000000000001', 'M-2', 'Forestal', 'operativo', 5000, 4),
  ('b0000000-0000-4000-8000-000000000003', 'aaaa0000-0000-4000-8000-000000000001', 'M-3', 'Autobomba', 'mantenimiento', 2500, 6),
  ('b0000000-0000-4000-8000-000000000004', 'aaaa0000-0000-4000-8000-000000000002', 'B-1', 'Autobomba', 'operativo', 4000, 5),
  ('b0000000-0000-4000-8000-000000000005', 'aaaa0000-0000-4000-8000-000000000003', 'X-1', 'Autobomba', 'operativo', 1000, 3);

-- Roles de la API para simular a quien llama (en Supabase PostgREST entra como "authenticator").
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator nologin; end if;
end $$;
grant anon, authenticated, service_role to authenticator;

-- Ejecuta una sentencia como esa persona, pasando por los permisos de la API. Devuelve 'ok:<texto>' o 'ERR:<sqlstate>:<mensaje>'.
create or replace function pg_temp.as_user(p_name text, p_sql text) returns text language plpgsql as $$
declare
  r text;
  v_sub text := case when p_name is null then '' else (select id::text from auth.users where email = lower(p_name) || '@x') end;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_sub, 'role', case when p_name is null then 'anon' else 'authenticated' end)::text, false);
  perform set_config('request.jwt.claim.sub', v_sub, false);
  perform set_config('request.jwt.claim.role', case when p_name is null then 'anon' else 'authenticated' end, false);
  execute 'set local session authorization authenticator';
  execute 'set local role ' || case when p_name is null then 'anon' else 'authenticated' end;
  execute p_sql into r;
  execute 'reset role';
  execute 'reset session authorization';
  return 'ok:' || coalesce(r, '');
exception when others then
  begin execute 'reset role'; execute 'reset session authorization'; exception when others then null; end;
  return 'ERR:' || sqlstate || ':' || left(sqlerrm, 160);
end $$;
grant execute on function pg_temp.as_user(text, text) to public;

-- Igual, como el despachador (clave de servicio).
create or replace function pg_temp.as_service(p_sql text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claim.role', 'service_role', false);
  execute 'set local session authorization authenticator';
  execute 'set local role service_role';
  execute p_sql into r;
  execute 'reset role';
  execute 'reset session authorization';
  return 'ok:' || coalesce(r, '');
exception when others then
  begin execute 'reset role'; execute 'reset session authorization'; exception when others then null; end;
  return 'ERR:' || sqlstate || ':' || left(sqlerrm, 160);
end $$;
grant execute on function pg_temp.as_service(text) to public;

-- Atajos: el resultado de una función como jsonb ('{"error": "<sqlstate>", "message": ...}' si falló).
create or replace function pg_temp.rpc(p_name text, p_sql text) returns jsonb language plpgsql as $$
declare r text;
begin
  r := pg_temp.as_user(p_name, p_sql);
  if left(r, 3) = 'ok:' then
    return coalesce(nullif(substring(r from 4), ''), 'null')::jsonb;
  end if;
  return jsonb_build_object('error', split_part(r, ':', 2), 'message', substring(r from position(':' in substring(r from 5)) + 5));
end $$;
grant execute on function pg_temp.rpc(text, text) to public;

-- Id de un cuartel convocado por nombre de cuartel dentro de una convocatoria.
create or replace function pg_temp.st(p_alert uuid, p_station text) returns uuid language sql volatile as $$
  select id from regional_alert_stations where alert_id = p_alert and station_name = p_station
$$;
grant execute on function pg_temp.st(uuid, text) to public;
