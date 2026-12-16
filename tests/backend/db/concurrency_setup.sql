-- Datos de la prueba de concurrencia de Alertas Regionales (la corre concurrency.mjs sobre una COPIA de la base de pruebas).
-- A diferencia de las suites test_*.sql, esto SÍ se confirma (commit): las sesiones en paralelo solo ven datos confirmados.
-- Cada línea que empieza con "ID|" la lee concurrency.mjs: ID|<nombre>|<convocatoria>|<cuartel convocado>.
\set QUIET on
\pset format unaligned
\pset footer off
\t on
set client_min_messages = warning;

begin;
\i fixture124.sql

\set S1 aaaa0000-0000-4000-8000-000000000001
\set S2 aaaa0000-0000-4000-8000-000000000002

-- Crea una convocatoria real con un solo cuartel en el nivel dado, como esa persona.
create or replace function pg_temp.mk(p_user text, p_level text, p_station text, p_receivers text[]) returns uuid language sql as $$
  select (pg_temp.rpc(p_user, format('select regional_alert_create(%L::jsonb, true)::text',
    jsonb_build_object('kind', 'real', 'description', 'Prueba de concurrencia', 'requesting_station_name', 'Cuartel Solicitante',
      'reference_point', 'Ruta 5 km 12', 'general_instructions', 'Presentarse en la plaza', 'collaboration_needed', 'Dotaciones',
      'stations', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('station_id', p_station, 'level', p_level,
        'receivers', (select jsonb_agg(t.prof(n)) from unnest(p_receivers) n))))))) ->> 'id')::uuid
$$;

select pg_temp.mk('coord', 'amarilla', :'S1', array['comun', 'cargaS1']) as a_ack1 \gset
select pg_temp.mk('coord', 'amarilla', :'S1', array['comun', 'cargaS1']) as a_ack2 \gset
select pg_temp.mk('coord', 'amarilla', :'S1', array['comun', 'cargaS1']) as a_ack3 \gset
select pg_temp.mk('coord', 'amarilla', :'S1', array['comun', 'cargaS1']) as a_ack4 \gset
select pg_temp.mk('coord', 'amarilla', :'S1', array['comun', 'cargaS1']) as a_ack5 \gset
select pg_temp.mk('coord', 'amarilla', :'S1', array['comun', 'cargaS1']) as a_ack6 \gset
select pg_temp.mk('coord', 'amarilla', :'S1', array['comun', 'cargaS1']) as a_tick1 \gset
select pg_temp.mk('coord', 'amarilla', :'S2', array['jefe']) as a_tick2 \gset
select pg_temp.mk('coord', 'amarilla', :'S1', array['comun', 'cargaS1']) as a_lift \gset
select pg_temp.mk('coord', 'amarilla', :'S1', array['comun', 'cargaS1']) as a_mix \gset
select pg_temp.mk('coord', 'amarilla', :'S2', array['jefe']) as a_fin \gset

select 'ID|' || n || '|' || a || '|' || (select id from regional_alert_stations where alert_id = a limit 1)
from (values ('ack1', :'a_ack1'::uuid), ('ack2', :'a_ack2'::uuid), ('ack3', :'a_ack3'::uuid), ('ack4', :'a_ack4'::uuid), ('ack5', :'a_ack5'::uuid), ('ack6', :'a_ack6'::uuid), ('tick1', :'a_tick1'::uuid), ('tick2', :'a_tick2'::uuid), ('lift', :'a_lift'::uuid),
             ('mix', :'a_mix'::uuid), ('fin', :'a_fin'::uuid)) v(n, a);

-- Identificadores de sesión de quienes van a operar.
select 'USER|' || n || '|' || (select id from auth.users where email = lower(n) || '@x')
from unnest(array['coord', 'admin', 'comun', 'cargaS1', 'jefe']) n;

select 'PROF|' || n || '|' || t.prof(n)
from unnest(array['comun', 'cargaS1']) n;

commit;
