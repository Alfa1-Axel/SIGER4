-- Pruebas de Alertas Regionales (0123 a 0129): permisos, flujos de amarilla, roja y roja directa, falta de respuesta,
-- levantamiento, finalización, simulacros, informes con permiso de 24 horas y despachador de avisos.
-- La corre `npm run test:db` (tests/backend/db/run.mjs), que antes arma la base con todas las migraciones. A mano, sobre
-- una base ya armada y desde esta carpeta:
--   psql -p 54329 -U postgres -d <base> -q -f test_0124_regional_alerts.sql
-- Todo ocurre dentro de una transacción que se deshace al final. La hora de la transacción no avanza: los plazos (5 minutos
-- sin respuesta, repetición cada 60 segundos, permisos de 24 horas) se prueban atrasando las marcas de tiempo guardadas.
\set QUIET on
\pset format unaligned
\pset footer off
\t on
set client_min_messages = warning;

begin;
\i fixture124.sql

-- Crear una convocatoria como esa persona (stations: arreglo jsonb de {station_id, level, receivers}).
create or replace function pg_temp.new_alert(p_user text, p_kind text, p_stations jsonb, p_issue boolean default true, p_desc text default 'Incendio forestal en cercanías de Villa del Rosario') returns jsonb language sql as $$
  select pg_temp.rpc(p_user, format('select regional_alert_create(%L::jsonb, %L)::text',
    jsonb_build_object('kind', p_kind, 'description', p_desc, 'requesting_station_name', 'Cuartel Solicitante', 'reference_point', 'Ruta 5 km 12',
      'latitude', -31.45, 'longitude', -64.19, 'location_url', 'https://maps.example/x', 'general_instructions', 'Presentarse en la plaza',
      'collaboration_needed', 'Dotaciones forestales', 'stations', p_stations), p_issue))
$$;
create or replace function pg_temp.item(p_station text, p_level text, p_receivers text[] default null) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('station_id', p_station, 'level', p_level,
    'receivers', (select jsonb_agg(t.prof(n)) from unnest(p_receivers) n)))
$$;
create or replace function pg_temp.call(p_user text, p_fn text, variadic p_args text[] default '{}') returns jsonb language sql as $$
  select pg_temp.rpc(p_user, format('select %s(%s)::text', p_fn, (select coalesce(string_agg(case when a is null then 'null' else quote_literal(a) end, ', '), '') from unnest(p_args) a)))
$$;
grant execute on function pg_temp.new_alert(text, text, jsonb, boolean, text), pg_temp.item(text, text, text[]), pg_temp.call(text, text, text[]) to public;

\set S1 aaaa0000-0000-4000-8000-000000000001
\set S2 aaaa0000-0000-4000-8000-000000000002
\set S3 aaaa0000-0000-4000-8000-000000000003

select '== 1. Quién ve el módulo';
select t.ok('informática: opera y es autoridad', (pg_temp.call('admin', 'regional_alert_my_access') ->> 'can_control')::boolean and (pg_temp.call('admin', 'regional_alert_my_access') ->> 'is_authority')::boolean and (pg_temp.call('admin', 'regional_alert_my_access') ->> 'is_informatica')::boolean);
select t.ok('el integrante de informática no es informatica_r4 para el módulo', not (pg_temp.call('integ', 'regional_alert_my_access') ->> 'has_access')::boolean);
select t.ok('Coordinador Regional: opera, autoridad, no informática', (pg_temp.call('coord', 'regional_alert_my_access') ->> 'is_coordinator')::boolean and (pg_temp.call('coord', 'regional_alert_my_access') ->> 'is_authority')::boolean and not (pg_temp.call('coord', 'regional_alert_my_access') ->> 'is_informatica')::boolean);
select t.ok('una persona con otro rol (delegado sin autorizar) no tiene acceso', not (pg_temp.call('deleg', 'regional_alert_my_access') ->> 'has_access')::boolean);
select t.ok('presidente de cuartel sin alerta: no ve el módulo', not (pg_temp.call('comun', 'regional_alert_my_access') ->> 'has_access')::boolean);
select t.ok('invitado y sin rol: no ven el módulo', not (pg_temp.call('inv1', 'regional_alert_my_access') ->> 'has_access')::boolean and not (pg_temp.call('sinrol', 'regional_alert_my_access') ->> 'has_access')::boolean);
select t.ok('sin sesión no se puede preguntar', pg_temp.as_user(null, 'select regional_alert_my_access()::text') like 'ERR:42501%');
select t.ok('sin sesión no se pueden crear convocatorias', pg_temp.as_user(null, 'select regional_alert_create(''{}''::jsonb)::text') like 'ERR:42501%');

select '== 2. Delegados del Coordinador Regional';
select t.ok('el delegado no autorizado no puede crear', (pg_temp.new_alert('deleg', 'real', jsonb_build_array(pg_temp.item(:'S2', 'amarilla'))) ->> 'error') = '42501');
select t.ok('un presidente de cuartel no autoriza delegados', (pg_temp.call('comun', 'regional_alert_grant_delegate', t.prof('deleg')::text) ->> 'error') = '42501');
select t.ok('el delegado no se autoriza solo', (pg_temp.call('deleg', 'regional_alert_grant_delegate', t.prof('deleg')::text) ->> 'error') = '42501');
select t.ok('el coordinador no autoriza a alguien de otra Regional', (pg_temp.call('coord', 'regional_alert_grant_delegate', t.prof('rec3')::text) ->> 'error') = '42501');
select t.ok('no se autoriza como delegado a quien ya tiene autoridad plena', (pg_temp.call('coord', 'regional_alert_grant_delegate', t.prof('admin')::text) ->> 'message') like '%autoridad plena%');
select t.ok('el coordinador autoriza a un delegado', (pg_temp.call('coord', 'regional_alert_grant_delegate', t.prof('deleg')::text, 'Cobertura de fin de semana') ->> 'ok')::boolean);
select t.ok('no se autoriza dos veces', (pg_temp.call('coord', 'regional_alert_grant_delegate', t.prof('deleg')::text) ->> 'message') like '%ya es delegado%');
select t.ok('el delegado activo ve el módulo', (pg_temp.call('deleg', 'regional_alert_my_access') ->> 'can_control')::boolean and (pg_temp.call('deleg', 'regional_alert_my_access') ->> 'has_access')::boolean and not (pg_temp.call('deleg', 'regional_alert_my_access') ->> 'is_authority')::boolean);
select t.ok('la autorización queda en el historial y en la auditoría', (select count(*) from regional_alert_events where event_type = 'delegado_autorizado') = 1 and (select count(*) from audit_logs where action = 'regional_alert_delegado_autorizado') = 1);
select t.ok('el delegado no autoriza a otro', (pg_temp.call('deleg', 'regional_alert_grant_delegate', t.prof('deleg2')::text) ->> 'error') = '42501');
select t.ok('el delegado no revoca', (pg_temp.call('deleg', 'regional_alert_revoke_delegate', t.prof('deleg')::text) ->> 'error') = '42501');
select t.ok('el delegado no busca personas en el directorio', (pg_temp.call('deleg', 'regional_alert_profile_directory', 'comun') ->> 'error') = '42501');
select t.ok('el coordinador busca personas de su Regional', jsonb_array_length(pg_temp.call('coord', 'regional_alert_profile_directory', 'deleg')) = 2);
select t.ok('el directorio no muestra personas de otra Regional al coordinador', jsonb_array_length(pg_temp.call('coord', 'regional_alert_profile_directory', 'rec3')) = 0);

select '== 3. Receptores por cuartel';
select t.ok('el delegado no configura receptores', (pg_temp.rpc('deleg', format('select regional_alert_set_station_receivers(%L, %L::uuid[])::text', :'S1', array[t.prof('comun'), t.prof('cargas1')])) ->> 'error') = '42501');
select t.ok('un presidente de cuartel no configura receptores', (pg_temp.rpc('comun', format('select regional_alert_set_station_receivers(%L, %L::uuid[])::text', :'S1', array[t.prof('comun')])) ->> 'error') = '42501');
select t.ok('el coordinador configura los receptores de S1', (pg_temp.rpc('coord', format('select regional_alert_set_station_receivers(%L, %L::uuid[])::text', :'S1', array[t.prof('comun'), t.prof('cargas1')])) ->> 'ok')::boolean);
select t.ok('configura los receptores de S2', (pg_temp.rpc('coord', format('select regional_alert_set_station_receivers(%L, %L::uuid[])::text', :'S2', array[t.prof('jefe')])) ->> 'ok')::boolean);
select t.ok('el coordinador de otra Regional no toca los cuarteles de esta', (pg_temp.rpc('coord2', format('select regional_alert_set_station_receivers(%L, %L::uuid[])::text', :'S1', array[t.prof('comun')])) ->> 'error') = '42501');
select t.ok('no se acepta un invitado como receptor', (pg_temp.rpc('coord', format('select regional_alert_set_station_receivers(%L, %L::uuid[])::text', :'S1', array[t.prof('inv1')])) ->> 'message') like '%no tiene un rol%');
select t.ok('la configuración queda en la historia (sin convocatoria) y solo la lee la autoridad', (select count(*) from regional_alert_events where alert_id is null and event_type = 'config_receptores') = 2
  and (pg_temp.as_user('coord', 'select count(*)::text from regional_alert_events where alert_id is null') = 'ok:3')
  and (pg_temp.as_user('deleg', 'select count(*)::text from regional_alert_events where alert_id is null') = 'ok:0')
  and (pg_temp.as_user('comun', 'select count(*)::text from regional_alert_events') = 'ok:0'));
select t.ok('la vista de configuración lista receptores y móviles operativos', (select (e ->> 'vehicles_ready')::int from jsonb_array_elements(pg_temp.call('coord', 'regional_alert_stations_overview')) e where e ->> 'name' = 'Villa del Rosario') = 2);
select t.ok('el coordinador de otra Regional no ve cuarteles ajenos', (select count(*) from jsonb_array_elements(pg_temp.call('coord2', 'regional_alert_stations_overview')) e where e ->> 'name' = 'Villa del Rosario') = 0);
select t.ok('un presidente de cuartel no ve la configuración', (pg_temp.call('comun', 'regional_alert_stations_overview') ->> 'error') = '42501');

select '== 4. Crear una convocatoria: amarilla en S1 y roja directa en S2';
select pg_temp.new_alert('coord', 'real', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun', 'cargas1']), pg_temp.item(:'S2', 'roja'))) as r \gset
select (:'r'::jsonb ->> 'id') as alert_a \gset
select t.ok('se crea activa con código AR-año-0001', (:'r'::jsonb ->> 'status') = 'activa' and (:'r'::jsonb ->> 'code') ~ '^AR-[0-9]{4}-0001$');
select t.ok('los cuarteles quedan pendientes de recepción, con la hora del servidor', (select count(*) from regional_alert_stations where alert_id = :'alert_a' and state = 'pendiente' and level_since = now() and next_notice_at = now() + interval '60 seconds') = 2);
select t.ok('la roja directa queda marcada', (select direct_red from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Río Segundo')) and not (select direct_red from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario')));
select t.ok('S2 toma los receptores configurados (no se eligieron)', (select count(*) from regional_alert_receivers where alert_station_id = pg_temp.st(:'alert_a', 'Río Segundo') and profile_id = t.prof('jefe')) = 1);
select t.ok('queda un aviso de emisión por receptor, en el nivel de cada cuartel', (select count(*) from regional_alert_push_attempts where alert_id = :'alert_a' and kind = 'emision' and status = 'pendiente' and notice_round = 0) = 3
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_a' and level = 'roja') = 1);
select t.ok('cada aviso trae un token propio de confirmación de procesamiento', (select count(distinct ack_token) from regional_alert_push_attempts where alert_id = :'alert_a') = 3);
select t.ok('la historia y la auditoría registran la creación y la emisión', (select count(*) from regional_alert_events where alert_id = :'alert_a' and event_type in ('convocatoria_creada', 'convocatoria_emitida', 'amarilla_emitida', 'roja_directa_emitida')) = 4
  and (select count(*) from audit_logs where action = 'regional_alert_convocatoria_emitida') = 1);
select t.ok('la autoría es la de la sesión, no la que mande el cliente', (select created_by = t.prof('coord') and created_by_name = 'coord' from regional_alerts where id = :'alert_a'));
select t.ok('un presidente de cuartel no crea convocatorias', (pg_temp.new_alert('comun', 'real', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun']))) ->> 'error') = '42501');
select t.ok('el coordinador de otra Regional no convoca cuarteles de esta', (pg_temp.new_alert('coord2', 'real', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun']))) ->> 'error') = '42501');
select t.ok('no se mezclan cuarteles de dos Regionales', (pg_temp.new_alert('admin', 'real', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun']), pg_temp.item(:'S3', 'amarilla', array['rec3']))) ->> 'message') like '%no es de la Regional%');
select t.ok('un receptor de otro cuartel no se acepta en una real', (pg_temp.new_alert('coord', 'real', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['jefe']))) ->> 'message') like '%no puede ser receptor%');
select t.ok('hace falta una descripción', (pg_temp.rpc('coord', format('select regional_alert_create(%L::jsonb)::text', jsonb_build_object('description', ' ', 'requesting_station_name', 'X', 'stations', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun']))))) ->> 'message') like '%Describí%');
select t.ok('hace falta quién solicita', (pg_temp.rpc('coord', format('select regional_alert_create(%L::jsonb)::text', jsonb_build_object('description', 'Algo', 'stations', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun']))))) ->> 'message') like '%solicita%');
select t.ok('la ubicación por coordenadas tiene que ser coherente', (pg_temp.rpc('coord', format('select regional_alert_create(%L::jsonb)::text', jsonb_build_object('description', 'Algo', 'requesting_station_name', 'X', 'latitude', -31.4, 'stations', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun']))))) ->> 'error') = '23514');
select t.ok('el delegado aún no autorizado no ve nada y el informático sí', (pg_temp.as_user('admin', 'select count(*)::text from regional_alerts') = 'ok:1') and (pg_temp.as_user('deleg2', 'select count(*)::text from regional_alerts') = 'ok:0'));

select '== 5. Permisos de lectura y escritura (RLS)';
select t.ok('el coordinador ve su convocatoria; el de otra Regional no', (pg_temp.as_user('coord', 'select count(*)::text from regional_alerts') = 'ok:1') and (pg_temp.as_user('coord2', 'select count(*)::text from regional_alerts') = 'ok:0'));
select t.ok('el receptor de S1 ve la convocatoria y solo su cuartel', (pg_temp.as_user('comun', 'select count(*)::text from regional_alerts') = 'ok:1') and (pg_temp.as_user('comun', 'select count(*)::text from regional_alert_stations') = 'ok:1')
  and (pg_temp.as_user('comun', 'select station_name from regional_alert_stations') = 'ok:Villa del Rosario'));
select t.ok('el receptor de S2 ve solo S2', (pg_temp.as_user('jefe', 'select station_name from regional_alert_stations') = 'ok:Río Segundo'));
select t.ok('sin rol, invitado, otra Regional y delegado sin autorizar no ven nada', (pg_temp.as_user('sinrol', 'select count(*)::text from regional_alerts') = 'ok:0') and (pg_temp.as_user('inv1', 'select count(*)::text from regional_alerts') = 'ok:0')
  and (pg_temp.as_user('rec3', 'select count(*)::text from regional_alerts') = 'ok:0') and (pg_temp.as_user('deleg2', 'select count(*)::text from regional_alert_stations') = 'ok:0'));
select t.ok('un receptor no ve la historia, los contactos ni los avisos de la Coordinación', (pg_temp.as_user('comun', 'select count(*)::text from regional_alert_events') = 'ok:0') and (pg_temp.as_user('comun', 'select count(*)::text from regional_alert_push_attempts') = 'ok:0') and (pg_temp.as_user('comun', 'select count(*)::text from regional_alert_contacts') = 'ok:0'));
select t.ok('nadie escribe directo: ni insert, ni update, ni delete', pg_temp.as_user('comun', format('update regional_alert_stations set state = %L', 'roja_recibida')) like 'ERR:42501%'
  and pg_temp.as_user('coord', format('update regional_alerts set status = %L', 'finalizada')) like 'ERR:42501%'
  and pg_temp.as_user('admin', 'delete from regional_alerts') like 'ERR:42501%'
  and pg_temp.as_user('comun', format('insert into regional_alert_receivers (alert_id, alert_station_id, profile_id, profile_name) values (%L, %L, %L, %L)', :'alert_a', pg_temp.st(:'alert_a', 'Villa del Rosario'), t.prof('sinrol'), 'sinrol')) like 'ERR:42501%'
  and pg_temp.as_user('admin', 'delete from regional_alert_events') like 'ERR:42501%'
  and pg_temp.as_user('comun', format('insert into regional_alert_confirmations (alert_id, alert_station_id, level, profile_name) values (%L, %L, %L, %L)', :'alert_a', pg_temp.st(:'alert_a', 'Villa del Rosario'), 'amarilla', 'x')) like 'ERR:42501%');
select t.ok('las funciones internas no se pueden llamar desde la API', pg_temp.as_user('admin', format('select ra_log(%L, null, %L)::text', :'alert_a', 'x')) like 'ERR:42501%'
  and pg_temp.as_user('admin', 'select regional_alerts_tick()::text') like 'ERR:42501%'
  and pg_temp.as_user('admin', 'select regional_alert_claim_attempts(5)::text') like 'ERR:42501%'
  and pg_temp.as_user('admin', format('select ra_queue_notice(%L, %L)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'), 'emision')) like 'ERR:42501%');
select t.ok('se ve la convocatoria completa solo con permiso: sin rol y de otra Regional reciben error', (pg_temp.call('sinrol', 'regional_alert_get', :'alert_a') ->> 'error') = '42501' and (pg_temp.call('coord2', 'regional_alert_get', :'alert_a') ->> 'error') = '42501');
select t.ok('el receptor de S1 recibe solo su cuartel, sin teléfonos ni contactos', (select jsonb_array_length(pg_temp.call('comun', 'regional_alert_get', :'alert_a') -> 'stations')) = 1
  and not (pg_temp.call('comun', 'regional_alert_get', :'alert_a') ->> 'can_control')::boolean
  and (pg_temp.call('comun', 'regional_alert_get', :'alert_a') #>> '{stations,0,station_phone}') is null);
select t.ok('el coordinador recibe todos los cuarteles y la lista de receptores', (select jsonb_array_length(pg_temp.call('coord', 'regional_alert_get', :'alert_a') -> 'stations')) = 2);

select '== 6. Amarilla: confirmar recepción (gana el primero)';
select t.ok('quien no es receptor de S1 no puede confirmar', (pg_temp.call('jefe', 'regional_alert_acknowledge', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'error') = '42501');
select t.ok('ni el coordinador confirma por el cuartel', (pg_temp.call('coord', 'regional_alert_acknowledge', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'error') = '42501');
select pg_temp.call('comun', 'regional_alert_acknowledge', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) as r \gset
select t.ok('el primero que confirma responde por el cuartel y pasa a "preparando"', (:'r'::jsonb ->> 'state') = 'preparando' and not (:'r'::jsonb ->> 'already')::boolean and (:'r'::jsonb ->> 'responsible_name') = 'comun');
select pg_temp.call('cargas1', 'regional_alert_acknowledge', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) as r \gset
select t.ok('el segundo ve que ya respondió el primero y no duplica nada', (:'r'::jsonb ->> 'already')::boolean and (:'r'::jsonb ->> 'responsible_name') = 'comun' and not (:'r'::jsonb ->> 'by_me')::boolean
  and (select count(*) from regional_alert_confirmations where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario')) = 1);
select t.ok('se cortan las repeticiones y los avisos pendientes de ese cuartel', (select next_notice_at is null from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario'))
  and (select count(*) from regional_alert_push_attempts where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario') and kind = 'emision' and status = 'omitido') = 2);
select t.ok('al otro receptor se le manda el aviso de "ya confirmada" (cierra su notificación)', (select count(*) from regional_alert_push_attempts where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario') and kind = 'confirmada' and profile_id = t.prof('cargas1')) = 1
  and (select count(*) from regional_alert_push_attempts where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario') and kind = 'confirmada') = 1);
select t.ok('la confirmación queda en la historia con el tiempo de respuesta', (select count(*) from regional_alert_events where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario') and event_type = 'amarilla_recibida' and actor_name = 'comun') = 1);
select t.ok('el estado de la convocatoria sigue "activa"', (select status from regional_alerts where id = :'alert_a') = 'activa');
select t.ok('quien confirma queda como visto', (select first_seen_at is not null from regional_alert_receivers where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario') and profile_id = t.prof('comun')));
select t.ok('marcar la alerta como vista distingue "la abrió" de "confirmó"', (pg_temp.call('cargas1', 'regional_alert_mark_seen', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'first_time')::boolean
  and not (pg_temp.call('cargas1', 'regional_alert_mark_seen', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'first_time')::boolean);

select '== 7. Ficha de recursos';
select t.ok('los móviles ofrecidos son los operativos del cuartel', jsonb_array_length(pg_temp.call('comun', 'regional_alert_station_vehicles', pg_temp.st(:'alert_a', 'Villa del Rosario')::text)) = 2);
select t.ok('otro cuartel no ve los móviles de S1', (pg_temp.call('jefe', 'regional_alert_station_vehicles', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'error') = '42501');
select t.ok('el móvil en mantenimiento no se acepta', (pg_temp.rpc('comun', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'),
  '[{"vehicle_id":"b0000000-0000-4000-8000-000000000003","personnel_count":4,"responsible_name":"A"}]')) ->> 'message') like '%no está operativo%');
select t.ok('un móvil de otro cuartel no se acepta', (pg_temp.rpc('comun', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'),
  '[{"vehicle_id":"b0000000-0000-4000-8000-000000000004","personnel_count":4,"responsible_name":"A"}]')) ->> 'message') like '%móvil de este cuartel%');
select t.ok('el mismo móvil dos veces no se acepta', (pg_temp.rpc('comun', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'),
  '[{"vehicle_id":"b0000000-0000-4000-8000-000000000001","personnel_count":4,"responsible_name":"A"},{"vehicle_id":"b0000000-0000-4000-8000-000000000001","personnel_count":2,"responsible_name":"B"}]')) ->> 'message') like '%repetido%');
select pg_temp.rpc('comun', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'),
  '[{"vehicle_id":"b0000000-0000-4000-8000-000000000001","personnel_count":5,"equipment":"Motobomba","responsible_name":"Of. Pérez","water_capacity_liters":99999}]')) as _r \gset
select t.ok('la capacidad hídrica sale del móvil: lo que mande el cliente se ignora', (:'_r'::jsonb ->> 'ok')::boolean
  and (select water_capacity_liters from regional_alert_units where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario')) = 3000);
select t.ok('la primera vez la ficha queda en borrador', (select sheet_status from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario')) = 'borrador');
select t.ok('no se puede enviar una ficha con una unidad sin efectivos', (pg_temp.rpc('comun', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'),
  '[{"vehicle_id":"b0000000-0000-4000-8000-000000000001","personnel_count":0,"responsible_name":"A"}]')) ->> 'ok')::boolean
  and (pg_temp.call('comun', 'regional_alert_submit_sheet', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'message') like '%al menos un efectivo%');
select t.ok('ni una sin responsable de la unidad', (pg_temp.rpc('comun', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'),
  '[{"vehicle_id":"b0000000-0000-4000-8000-000000000001","personnel_count":3,"responsible_name":" "}]')) ->> 'ok')::boolean
  and (pg_temp.call('comun', 'regional_alert_submit_sheet', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'message') like '%responsable%');
select t.ok('ni una sin unidades', (pg_temp.rpc('comun', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'), '[]')) ->> 'ok')::boolean
  and (pg_temp.call('comun', 'regional_alert_submit_sheet', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'message') like '%al menos una unidad%');
select t.ok('otro cuartel no escribe en la ficha de S1', (pg_temp.rpc('jefe', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'), '[]')) ->> 'error') = '42501');
select pg_temp.rpc('comun', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'),
  '[{"vehicle_id":"b0000000-0000-4000-8000-000000000001","personnel_count":5,"equipment":"Motobomba","responsible_name":"Of. Pérez"},{"vehicle_id":"b0000000-0000-4000-8000-000000000002","personnel_count":3,"equipment":"Herramientas forestales","responsible_name":"Sgto. Gómez"}]')) as _r \gset
select t.ok('dos unidades con totales por cuartel (móviles, efectivos, hídrica y equipamiento)', (:'_r'::jsonb ->> 'ok')::boolean
  and (select (ra_station_json(pg_temp.st(:'alert_a', 'Villa del Rosario'), false) -> 'totals') = '{"units": 2, "personnel": 8, "water_liters": 8000, "equipment": "M-1: Motobomba | M-2: Herramientas forestales"}'::jsonb));
select t.ok('una edición vieja no pisa a la nueva (control de versión)', (pg_temp.rpc('comun', format('select regional_alert_save_sheet(%L, %L::jsonb, 0)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'), '[]')) ->> 'message') like '%cambió mientras%');
select pg_temp.call('comun', 'regional_alert_submit_sheet', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) as _r \gset
select t.ok('se envía y queda bloqueada: la amarilla pasa a "ficha enviada"', (:'_r'::jsonb ->> 'state') = 'ficha_enviada'
  and (select sheet_status = 'enviada' and sheet_submitted_by_name = 'comun' from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario')));
select t.ok('la ficha enviada no la edita el cuartel', (pg_temp.rpc('comun', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'), '[]')) ->> 'message') like '%bloqueada%');
select pg_temp.rpc('deleg2', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'), '[]')) as _r1 \gset
select pg_temp.rpc('coord', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'),
  '[{"vehicle_id":"b0000000-0000-4000-8000-000000000001","personnel_count":6,"equipment":"Motobomba","responsible_name":"Of. Pérez"},{"vehicle_id":"b0000000-0000-4000-8000-000000000002","personnel_count":3,"equipment":"Herramientas forestales","responsible_name":"Sgto. Gómez"}]')) as _r2 \gset
select t.ok('el delegado no autorizado todavía no la edita; el coordinador sí, directo', (:'_r1'::jsonb ->> 'error') = '42501' and (:'_r2'::jsonb ->> 'ok')::boolean);
select t.ok('la edición directa guarda el antes y el después y avisa al cuartel', (select count(*) from regional_alert_events where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario') and event_type = 'ficha_modificada_coordinacion'
    and (old_value -> 0 ->> 'efectivos') = '5' and (new_value -> 0 ->> 'efectivos') = '6') = 1
  and (select count(*) from regional_alert_push_attempts where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario') and kind = 'ficha_modificada') = 2);
select t.ok('el receptor no reabre su ficha', (pg_temp.call('comun', 'regional_alert_reopen_sheet', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'error') = '42501');
select pg_temp.call('coord', 'regional_alert_reopen_sheet', pg_temp.st(:'alert_a', 'Villa del Rosario')::text, 'Falta sumar un móvil') as _r \gset
select t.ok('la Coordinación reabre la ficha: la amarilla vuelve a "preparando" y el cuartel recibe aviso', (:'_r'::jsonb ->> 'state') = 'preparando'
  and (select sheet_status = 'reabierta' from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario'))
  and (select count(*) from regional_alert_push_attempts where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario') and kind = 'ficha_reabierta') = 2);
select pg_temp.rpc('comun', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'),
  '[{"vehicle_id":"b0000000-0000-4000-8000-000000000001","personnel_count":6,"equipment":"Motobomba","responsible_name":"Of. Pérez"},{"vehicle_id":"b0000000-0000-4000-8000-000000000002","personnel_count":4,"equipment":"Herramientas forestales","responsible_name":"Sgto. Gómez"}]')) as _r1 \gset
select pg_temp.call('comun', 'regional_alert_submit_sheet', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) as _r2 \gset
select t.ok('el cuartel la corrige y la vuelve a enviar', (:'_r1'::jsonb ->> 'ok')::boolean and (:'_r2'::jsonb ->> 'state') = 'ficha_enviada');
select t.ok('"En camino" no se puede marcar desde una amarilla', (pg_temp.call('comun', 'regional_alert_mark_moving', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'message') like '%confirmar la alerta roja%');
select t.ok('las cuatro novedades de la ficha quedan en la línea de tiempo', (select count(*) from regional_alert_events where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario') and event_type in ('ficha_enviada', 'ficha_reabierta', 'ficha_modificada_coordinacion')) = 4);

select '== 8. Pasar de amarilla a roja';
select t.ok('el receptor no pasa a roja', (pg_temp.rpc('comun', format('select regional_alert_escalate(%L, %L::jsonb)::text', :'alert_a', jsonb_build_array(jsonb_build_object('alert_station_id', pg_temp.st(:'alert_a', 'Villa del Rosario'))))) ->> 'error') = '42501');
select t.ok('el delegado no autorizado tampoco', (pg_temp.rpc('deleg2', format('select regional_alert_escalate(%L, %L::jsonb)::text', :'alert_a', jsonb_build_array(jsonb_build_object('alert_station_id', pg_temp.st(:'alert_a', 'Villa del Rosario'))))) ->> 'error') = '42501');
select t.ok('no se pasa a roja una que ya es roja', (pg_temp.rpc('coord', format('select regional_alert_escalate(%L, %L::jsonb)::text', :'alert_a', jsonb_build_array(jsonb_build_object('alert_station_id', pg_temp.st(:'alert_a', 'Río Segundo'))))) ->> 'message') like '%no está en alerta amarilla%');
select t.ok('la Coordinación pasa S1 a roja con su instrucción y ubicación', (pg_temp.rpc('coord', format('select regional_alert_escalate(%L, %L::jsonb)::text', :'alert_a', jsonb_build_array(jsonb_build_object(
  'alert_station_id', pg_temp.st(:'alert_a', 'Villa del Rosario'), 'red_instructions', 'Dirigirse al punto de reunión de la plaza', 'red_reference_point', 'Plaza central', 'red_latitude', -31.5, 'red_longitude', -64.2)))) ->> 'escalated')::int = 1);
select t.ok('S1 queda roja, pendiente de recepción, con repetición en marcha y sin responsable', (select level = 'roja' and state = 'pendiente' and notice_round = 1 and next_notice_at = now() + interval '60 seconds' and responsible_name is null
  and red_instructions = 'Dirigirse al punto de reunión de la plaza' and red_latitude = -31.5 and not direct_red from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario')));
select t.ok('la ficha de la amarilla se conserva para la roja', (select sheet_status = 'enviada' from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario')) and (select count(*) from regional_alert_units where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario')) = 2);
select t.ok('los receptores reciben el aviso rojo (ronda 1), nunca repetido', (select count(*) from regional_alert_push_attempts where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario') and kind = 'escalada' and level = 'roja' and notice_round = 1) = 2);
select pg_temp.call('cargas1', 'regional_alert_acknowledge', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) as _r1 \gset
select pg_temp.call('comun', 'regional_alert_acknowledge', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) as _r2 \gset
select t.ok('"Roja recibida": el primero gana y el cuartel responde por esa persona', (:'_r1'::jsonb ->> 'state') = 'roja_recibida' and (:'_r2'::jsonb ->> 'already')::boolean
  and (select count(*) from regional_alert_confirmations where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario')) = 2
  and (select responsible_name from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario')) = 'cargaS1');
select t.ok('se muestra a la Coordinación quién confirmó cada nivel', (select jsonb_array_length(e -> 'confirmations') from jsonb_array_elements(pg_temp.call('coord', 'regional_alert_get', :'alert_a') -> 'stations') e where e ->> 'station_name' = 'Villa del Rosario') = 2);
select pg_temp.call('cargas1', 'regional_alert_mark_moving', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) as _r \gset
select t.ok('"Unidad desplazándose" con la ficha completa; la Coordinación recibe la movilización', (:'_r'::jsonb ->> 'state') = 'desplazandose'
  and (select deployed_at is not null from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario'))
  and (select status from regional_alerts where id = :'alert_a') = 'movilizacion_parcial'
  and (select count(*) from regional_alert_push_attempts where alert_station_id = pg_temp.st(:'alert_a', 'Villa del Rosario') and kind = 'movilizacion' and profile_id in (t.prof('coord'), t.prof('admin'), t.prof('admin2'), t.prof('deleg'))) = 4
  and not exists (select 1 from regional_alert_push_attempts where kind = 'movilizacion' and profile_id = t.prof('cargas1')));
select t.ok('ya desplazándose, volver a marcarlo no duplica', (pg_temp.call('cargas1', 'regional_alert_mark_moving', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'already')::boolean);
select t.ok('el cuartel no modifica la ficha de una unidad en camino', (pg_temp.rpc('cargas1', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Villa del Rosario'), '[]')) ->> 'message') like '%ya se desplaza%');

select '== 9. Roja directa: sin paquetes previos, ficha antes de salir';
select pg_temp.call('jefe', 'regional_alert_acknowledge', pg_temp.st(:'alert_a', 'Río Segundo')::text) as _r \gset
select t.ok('el primero confirma "Roja recibida" y cortan las repeticiones', (:'_r'::jsonb ->> 'state') = 'roja_recibida'
  and (select next_notice_at is null from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Río Segundo')));
select t.ok('sin ficha no se puede salir', (pg_temp.call('jefe', 'regional_alert_mark_moving', pg_temp.st(:'alert_a', 'Río Segundo')::text) ->> 'message') like 'Antes de salir%');
select t.ok('la ficha de la roja directa exige efectivos y responsable', (pg_temp.rpc('jefe', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Río Segundo'),
  '[{"vehicle_id":"b0000000-0000-4000-8000-000000000004","personnel_count":0,"responsible_name":"Sgto. Díaz"}]')) ->> 'ok')::boolean
  and (pg_temp.call('jefe', 'regional_alert_mark_moving', pg_temp.st(:'alert_a', 'Río Segundo')::text) ->> 'message') like '%al menos un efectivo%');
select pg_temp.rpc('jefe', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_a', 'Río Segundo'),
  '[{"vehicle_id":"b0000000-0000-4000-8000-000000000004","personnel_count":3,"equipment":"Tanque auxiliar","responsible_name":"Sgto. Díaz"}]')) as _r1 \gset
select pg_temp.call('jefe', 'regional_alert_mark_moving', pg_temp.st(:'alert_a', 'Río Segundo')::text) as _r2 \gset
select t.ok('con la ficha completa sale: queda enviada y la Coordinación recibe los datos', (:'_r1'::jsonb ->> 'ok')::boolean and (:'_r2'::jsonb ->> 'state') = 'desplazandose'
  and (select sheet_status = 'enviada' and sheet_submitted_by_name = 'jefe' from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Río Segundo'))
  and (select (new_value -> 'totales' ->> 'water_liters') = '4000' and (new_value ->> 'directa') = 'true' from regional_alert_events where alert_station_id = pg_temp.st(:'alert_a', 'Río Segundo') and event_type = 'unidad_desplazandose'));
select t.ok('el retorno no se puede confirmar antes de salir ni por otro cuartel', (pg_temp.call('comun', 'regional_alert_confirm_return', pg_temp.st(:'alert_a', 'Río Segundo')::text) ->> 'error') = '42501');

select '== 10. Dos convocatorias a la vez: no se mezclan';
select pg_temp.new_alert('coord', 'real', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun'])), true, 'Accidente en ruta 9') as r \gset
select (:'r'::jsonb ->> 'id') as alert_b \gset
select t.ok('S1 entra en una segunda convocatoria (AR-año-0002) sin tocar la primera', (:'r'::jsonb ->> 'code') ~ '-0002$' and (select state from regional_alert_stations where id = pg_temp.st(:'alert_b', 'Villa del Rosario')) = 'pendiente'
  and (select state from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario')) = 'desplazandose');
select t.ok('quien recibe ve las dos, cada una con su estado', (select count(*) from jsonb_array_elements(pg_temp.call('comun', 'regional_alert_my_active')) e where e ->> 'alert_id' in (:'alert_a', :'alert_b')) = 2
  and (select count(*) from jsonb_array_elements(pg_temp.call('comun', 'regional_alert_my_active')) e where (e ->> 'needs_confirmation')::boolean) = 1);
select t.ok('confirmar una no confirma la otra', (pg_temp.call('comun', 'regional_alert_acknowledge', pg_temp.st(:'alert_b', 'Villa del Rosario')::text) ->> 'state') = 'preparando'
  and (select state from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario')) = 'desplazandose');
select t.ok('la lista de la Coordinación muestra las dos con sus conteos', jsonb_array_length(pg_temp.call('coord', 'regional_alert_list', 'real', 'false')) = 2);

select '== 11. Falta de respuesta, repeticiones y contacto';
select pg_temp.new_alert('coord', 'real', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun', 'cargas1'])), true, 'Búsqueda de persona en zona rural') as r \gset
select (:'r'::jsonb ->> 'id') as alert_n \gset
select t.ok('el despachador no repite antes de tiempo', (pg_temp.as_service('select regional_alerts_tick()::text') = 'ok:{"repeated": 0, "no_response": 0}'));
update regional_alert_stations set next_notice_at = now() - interval '1 second' where alert_id = :'alert_n';
select pg_temp.as_service('select regional_alerts_tick()::text') as r \gset
select t.ok('a los 60 segundos repite el aviso al cuartel que no confirmó (ronda 1, un aviso por receptor)', substring(:'r' from 4)::jsonb ->> 'repeated' = '1'
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_n' and kind = 'repeticion' and notice_round = 1) = 2
  and (select notice_round = 1 and next_notice_at = now() + interval '59 seconds' from regional_alert_stations where alert_id = :'alert_n'));
select t.ok('correr el despachador otra vez no duplica el aviso de la misma ronda', substring(pg_temp.as_service('select regional_alerts_tick()::text') from 4)::jsonb ->> 'repeated' = '0'
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_n' and kind = 'repeticion') = 2);
update regional_alert_stations set next_notice_at = now() - interval '1 second' where alert_id = :'alert_n';
select pg_temp.as_service('select regional_alerts_tick()::text') as r \gset
select t.ok('la ronda siguiente es otra (ronda 2)', (select count(*) from regional_alert_push_attempts where alert_id = :'alert_n' and kind = 'repeticion' and notice_round = 2) = 2);
select t.ok('antes de los 5 minutos no hay "sin respuesta"', (select state from regional_alert_stations where alert_id = :'alert_n') = 'pendiente');
update regional_alert_stations set level_since = now() - interval '6 minutes', next_notice_at = now() - interval '1 second' where alert_id = :'alert_n';
select pg_temp.as_service('select regional_alerts_tick()::text') as r \gset
select t.ok('a los 5 minutos queda "sin respuesta", con la advertencia de contacto pendiente', substring(:'r' from 4)::jsonb ->> 'no_response' = '1'
  and (select state = 'sin_respuesta' and no_response_at = now() and pending_contact_since = now() from regional_alert_stations where alert_id = :'alert_n'));
select t.ok('se avisa a la Coordinación, a Informática y al delegado activo (una vez cada uno)', (select count(*) from regional_alert_push_attempts where alert_id = :'alert_n' and kind = 'sin_respuesta' and level = 'amarilla'
    and profile_id in (t.prof('coord'), t.prof('admin'), t.prof('admin2'), t.prof('deleg'))) = 4
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_n' and kind = 'sin_respuesta') = 4);
select t.ok('el aviso al cuartel sigue repitiéndose después de marcar la falta de respuesta', (select count(*) from regional_alert_push_attempts where alert_id = :'alert_n' and kind = 'repeticion' and notice_round = 3) = 2
  and (select next_notice_at is not null from regional_alert_stations where alert_id = :'alert_n'));
select pg_temp.as_service('select regional_alerts_tick()::text') as r \gset
select t.ok('correr otra vez no marca dos veces la falta de respuesta', substring(:'r' from 4)::jsonb ->> 'no_response' = '0' and (select count(*) from regional_alert_events where alert_id = :'alert_n' and event_type = 'sin_respuesta') = 1);
select t.ok('la consola muestra la advertencia pendiente y la lista la cuenta', (select (e ->> 'pending_contact_since') is not null from jsonb_array_elements(pg_temp.call('coord', 'regional_alert_get', :'alert_n') -> 'stations') e)
  and (select (e #>> '{counts,contactos_pendientes}')::int = 1 and (e #>> '{counts,sin_respuesta}')::int = 1 from jsonb_array_elements(pg_temp.call('coord', 'regional_alert_list', 'real', 'false')) e where e ->> 'id' = :'alert_n'));
update profiles set phone = '+54 351 555 0101' where id = t.prof('comun');
select t.ok('con el teléfono cargado, la Coordinación lo ve; quien recibe no ve los de otros', (select e -> 'receivers' @> '[{"phone": "+54 351 555 0101"}]'::jsonb from jsonb_array_elements(pg_temp.call('coord', 'regional_alert_get', :'alert_n') -> 'stations') e)
  and not (select e -> 'receivers' @> '[{"phone": "+54 351 555 0101"}]'::jsonb from jsonb_array_elements(pg_temp.call('cargas1', 'regional_alert_get', :'alert_n') -> 'stations') e));
select t.ok('un receptor no registra contactos', (pg_temp.call('comun', 'regional_alert_register_contact', pg_temp.st(:'alert_n', 'Villa del Rosario')::text, 'llamada', 'respondido') ->> 'error') = '42501');
select t.ok('"delegado a otra persona" pide a quién', (pg_temp.call('coord', 'regional_alert_register_contact', pg_temp.st(:'alert_n', 'Villa del Rosario')::text, 'llamada', 'delegado') ->> 'message') like '%a quién%');
select t.ok('"otro" pide una explicación', (pg_temp.call('coord', 'regional_alert_register_contact', pg_temp.st(:'alert_n', 'Villa del Rosario')::text, 'whatsapp', 'otro') ->> 'message') like '%Explicá%');
select t.ok('el resultado tiene que ser uno de los cuatro', (pg_temp.call('coord', 'regional_alert_register_contact', pg_temp.st(:'alert_n', 'Villa del Rosario')::text, 'llamada', 'quizas') ->> 'message') like '%Elegí el resultado%');
select pg_temp.call('coord', 'regional_alert_register_contact', pg_temp.st(:'alert_n', 'Villa del Rosario')::text, 'llamada', 'sin_respuesta', 'Presidente', null, 'Atiende el contestador') as _r \gset
select t.ok('registrar el contacto resuelve la advertencia, sin bloquear lo demás', (:'_r'::jsonb ->> 'resolved')::boolean
  and (select pending_contact_since is null from regional_alert_stations where alert_id = :'alert_n')
  and (select count(*) from regional_alert_contacts where alert_id = :'alert_n') = 1);
select t.ok('el contacto queda en la historia', (select count(*) from regional_alert_events where alert_id = :'alert_n' and event_type = 'contacto_registrado') = 1);
select pg_temp.call('cargas1', 'regional_alert_acknowledge', pg_temp.st(:'alert_n', 'Villa del Rosario')::text) as _r \gset
select t.ok('aun "sin respuesta", el cuartel puede confirmar y se normaliza', (:'_r'::jsonb ->> 'state') = 'preparando'
  and (select next_notice_at is null from regional_alert_stations where alert_id = :'alert_n')
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_n' and status = 'pendiente' and kind in ('repeticion', 'emision', 'sin_respuesta')) = 0);
select t.ok('los contactos, las confirmaciones, la historia y las convocatorias no se modifican ni se borran ni siquiera con la clave de servicio', pg_temp.as_service(format('update regional_alert_contacts set notes = %L', 'x')) like 'ERR:42501:El historial%'
  and pg_temp.as_service('delete from regional_alert_contacts') like 'ERR:42501:El historial%'
  and pg_temp.as_service('update regional_alert_confirmations set profile_name = ''x''') like 'ERR:42501:El historial%'
  and pg_temp.as_service('update regional_alert_events set detail = ''x''') like 'ERR:42501:El historial%'
  and pg_temp.as_service('delete from regional_alert_events') like 'ERR:42501:El historial%'
  and pg_temp.as_service('delete from regional_alerts') like 'ERR:42501:El historial%');

select '== 12. Delegados: actúan mientras estén autorizados';
select pg_temp.new_alert('deleg', 'real', jsonb_build_array(pg_temp.item(:'S2', 'amarilla')), true, 'Incendio de pastizal') as r \gset
select (:'r'::jsonb ->> 'id') as alert_d \gset
select t.ok('el delegado activo crea convocatorias', (:'r'::jsonb ->> 'status') = 'activa' and (select created_by = t.prof('deleg') from regional_alerts where id = :'alert_d'));
select t.ok('el delegado ve las convocatorias de su Regional', (pg_temp.as_user('deleg', 'select count(*)::text from regional_alerts') = 'ok:4'));
select t.ok('el delegado no inicia simulacros', (pg_temp.new_alert('deleg', 'simulacro', jsonb_build_array(pg_temp.item(:'S2', 'amarilla'))) ->> 'error') = '42501');
select t.ok('el delegado no otorga accesos a informes', (pg_temp.rpc('deleg', format('select regional_alert_report_grant(%L, %L, %L)::text', :'alert_d', t.prof('jefe'), 'ver')) ->> 'error') = '42501');
select t.ok('el delegado cambia receptores de la convocatoria', (pg_temp.rpc('deleg', format('select regional_alert_set_receivers(%L, %L::uuid[])::text', pg_temp.st(:'alert_d', 'Río Segundo'), array[t.prof('jefe')])) ->> 'ok')::boolean);
select t.ok('el delegado levanta la alerta de un cuartel', (pg_temp.rpc('deleg', format('select regional_alert_lift(%L, %L, %L, %L)::text', :'alert_d', 'cuartel', pg_temp.st(:'alert_d', 'Río Segundo'), 'Falsa alarma')) ->> 'lifted')::int = 1);
select pg_temp.call('coord', 'regional_alert_revoke_delegate', t.prof('deleg')::text) as _r \gset
select t.ok('el coordinador revoca al delegado y queda en la auditoría', (:'_r'::jsonb ->> 'ok')::boolean
  and (select count(*) from audit_logs where action = 'regional_alert_delegado_revocado') = 1);
select t.ok('revocado: ya no crea, no opera y no ve nada', (pg_temp.new_alert('deleg', 'real', jsonb_build_array(pg_temp.item(:'S2', 'amarilla'))) ->> 'error') = '42501'
  and (pg_temp.as_user('deleg', 'select count(*)::text from regional_alerts') = 'ok:0')
  and (pg_temp.call('deleg', 'regional_alert_lift', :'alert_d', 'amarillas') ->> 'error') = '42501'
  and not (pg_temp.call('deleg', 'regional_alert_my_access') ->> 'has_access')::boolean);
select t.ok('revocar a quien no es delegado da error', (pg_temp.call('coord', 'regional_alert_revoke_delegate', t.prof('deleg')::text) ->> 'message') like '%no es un delegado activo%');
select pg_temp.call('admin', 'regional_alert_grant_delegate', t.prof('deleg2')::text) as _r1 \gset
select jsonb_array_length(pg_temp.call('coord', 'regional_alert_list_delegates')) as _n1 \gset
select pg_temp.call('admin', 'regional_alert_revoke_delegate', t.prof('deleg2')::text) as _r2 \gset
select t.ok('Informática autoriza y revoca a otra persona; la lista muestra activos y revocados', (:'_r1'::jsonb ->> 'ok')::boolean and :_n1 = 2 and (:'_r2'::jsonb ->> 'ok')::boolean
  and (select count(*) from jsonb_array_elements(pg_temp.call('coord', 'regional_alert_list_delegates')) e where (e ->> 'active')::boolean) = 0);
select t.ok('el delegado que lo fue puede autorizarse otra vez (dura hasta que se revoque)', (pg_temp.call('coord', 'regional_alert_grant_delegate', t.prof('deleg')::text) ->> 'ok')::boolean);

select '== 13. Levantar y finalizar';
select t.ok('quien recibe no levanta', (pg_temp.call('comun', 'regional_alert_lift', :'alert_a', 'rojas') ->> 'error') = '42501');
select t.ok('hay que elegir qué levantar', (pg_temp.call('coord', 'regional_alert_lift', :'alert_a', 'todo') ->> 'message') like '%Elegí qué levantar%');
select pg_temp.call('coord', 'regional_alert_lift', :'alert_a', 'rojas', null, 'Fuego controlado') as _r \gset
select t.ok('se levantan las rojas: las unidades en camino siguen "desplazándose" hasta confirmar el retorno', (:'_r'::jsonb ->> 'lifted')::int = 2
  and (select count(*) from regional_alert_stations where alert_id = :'alert_a' and state = 'desplazandose' and lifted_at is not null and lifted_level = 'roja') = 2
  and (select status from regional_alerts where id = :'alert_a') = 'rojas_levantadas');
select t.ok('el aviso de levantamiento dice que es roja, a cada receptor', (select count(*) from regional_alert_push_attempts where alert_id = :'alert_a' and kind = 'levantada' and level = 'roja') = 3);
select t.ok('no queda nada pendiente de las repeticiones o emisiones', not exists (select 1 from regional_alert_push_attempts where alert_id = :'alert_a' and status = 'pendiente' and kind in ('emision', 'repeticion', 'escalada')));
select t.ok('no hay rojas para levantar de nuevo', (pg_temp.call('coord', 'regional_alert_lift', :'alert_a', 'rojas') ->> 'message') like '%No hay alertas activas%');
select pg_temp.call('cargas1', 'regional_alert_confirm_return', pg_temp.st(:'alert_a', 'Villa del Rosario')::text, 'Sin novedad') as _r \gset
select t.ok('quien está en camino confirma su retorno; la Coordinación lo recibe', (:'_r'::jsonb ->> 'state') = 'retorno'
  and (select returned_by_name = 'cargaS1' and return_note = 'Sin novedad' from regional_alert_stations where id = pg_temp.st(:'alert_a', 'Villa del Rosario'))
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_a' and kind = 'retorno') = 4);
select t.ok('confirmar dos veces el retorno no duplica', (pg_temp.call('cargas1', 'regional_alert_confirm_return', pg_temp.st(:'alert_a', 'Villa del Rosario')::text) ->> 'already')::boolean);
select t.ok('el retorno de un cuartel no lo confirma otro', (pg_temp.call('comun', 'regional_alert_confirm_return', pg_temp.st(:'alert_a', 'Río Segundo')::text) ->> 'error') = '42501');
select pg_temp.call('coord', 'regional_alert_finalize', :'alert_a', 'Emergencia terminada') as _r \gset
select t.ok('la convocatoria finalizada con una unidad todavía en camino queda finalizada, no archivada', (:'_r'::jsonb ->> 'status') = 'finalizada' and (:'_r'::jsonb ->> 'pending_returns') = '1'
  and (select status = 'finalizada' and finalized_at = now() and finalize_reason = 'Emergencia terminada' from regional_alerts where id = :'alert_a'));
select t.ok('una finalizada no se modifica', (pg_temp.rpc('coord', format('select regional_alert_update(%L, %L::jsonb)::text', :'alert_a', '{"description": "Otra"}')) ->> 'message') like '%finalizada%'
  and (pg_temp.call('coord', 'regional_alert_finalize', :'alert_a') ->> 'message') like '%ya está finalizada%');
select pg_temp.as_user('jefe', format('select count(*)::text from regional_alerts where id = %L', :'alert_a')) as _v \gset
select pg_temp.call('jefe', 'regional_alert_confirm_return', pg_temp.st(:'alert_a', 'Río Segundo')::text) as _r \gset
select t.ok('el cuartel que sigue en camino todavía ve la convocatoria y confirma el retorno; entonces se archiva sola', :'_v' = 'ok:1' and (:'_r'::jsonb ->> 'archived')::boolean
  and (select status = 'archivada' and archived_at is not null from regional_alerts where id = :'alert_a'));
select t.ok('nada se borra: la convocatoria, sus cuarteles, la ficha y la historia siguen', (select count(*) from regional_alert_stations where alert_id = :'alert_a') = 2 and (select count(*) from regional_alert_units where alert_id = :'alert_a') = 3
  and (select count(*) from regional_alert_events where alert_id = :'alert_a') > 20);
select pg_temp.call('coord', 'regional_alert_finalize', :'alert_b', 'Fin del operativo') as _r \gset
select t.ok('finalizar una convocatoria completa avisa a los cuarteles que quedaban activos (levanta todo)', (:'_r'::jsonb ->> 'lifted')::int = 1
  and (select state = 'levantada' from regional_alert_stations where id = pg_temp.st(:'alert_b', 'Villa del Rosario'))
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_b' and kind = 'levantada' and level = 'total') = 1
  and (select status from regional_alerts where id = :'alert_b') = 'archivada');
select pg_temp.new_alert('coord', 'real', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun']), pg_temp.item(:'S2', 'roja', array['jefe'])), true, 'Incendio con dos niveles') as r \gset
select (:'r'::jsonb ->> 'id') as alert_h \gset
select pg_temp.call('coord', 'regional_alert_lift', :'alert_h', 'amarillas') as _r \gset
select t.ok('levantar solo las amarillas deja la convocatoria en "amarillas levantadas" mientras haya rojas activas', (:'_r'::jsonb ->> 'status') = 'amarillas_levantadas'
  and (select state from regional_alert_stations where id = pg_temp.st(:'alert_h', 'Villa del Rosario')) = 'levantada'
  and (select state from regional_alert_stations where id = pg_temp.st(:'alert_h', 'Río Segundo')) = 'pendiente'
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_h' and kind = 'levantada' and level = 'amarilla') = 1);
select t.ok('un cuartel con la alerta levantada ya no puede confirmarla', (pg_temp.call('comun', 'regional_alert_acknowledge', pg_temp.st(:'alert_h', 'Villa del Rosario')::text) ->> 'message') like '%ya fue levantada%');
select t.ok('levantar las rojas que quedan cierra el ciclo; la convocatoria se finaliza y archiva', (pg_temp.call('coord', 'regional_alert_lift', :'alert_h', 'rojas') ->> 'lifted')::int = 1
  and (pg_temp.call('coord', 'regional_alert_finalize', :'alert_h') ->> 'status') = 'archivada');

select '== 14. Borradores, modificaciones y receptores';
select pg_temp.new_alert('coord', 'real', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun'])), false, 'Borrador de prueba') as r \gset
select (:'r'::jsonb ->> 'id') as alert_e \gset
select pg_temp.as_user('comun', format('select count(*)::text from regional_alerts where id = %L', :'alert_e')) as _v \gset
select t.ok('un borrador no avisa a nadie ni lo ven los receptores', (:'r'::jsonb ->> 'status') = 'borrador' and not exists (select 1 from regional_alert_push_attempts where alert_id = :'alert_e')
  and :'_v' = 'ok:0' and (pg_temp.call('comun', 'regional_alert_get', :'alert_e') ->> 'error') = '42501');
select pg_temp.rpc('coord', format('select regional_alert_add_stations(%L, %L::jsonb)::text', :'alert_e', jsonb_build_array(pg_temp.item(:'S2', 'roja')))) as _r1 \gset
select pg_temp.call('coord', 'regional_alert_remove_station', pg_temp.st(:'alert_e', 'Río Segundo')::text) as _r2 \gset
select t.ok('en el borrador se puede sumar y sacar un cuartel', (:'_r1'::jsonb ->> 'added')::int = 1 and (:'_r2'::jsonb ->> 'ok')::boolean
  and not exists (select 1 from regional_alert_stations where alert_id = :'alert_e' and station_name = 'Río Segundo'));
select t.ok('el cuartel repetido o ya incluido no se acepta', (pg_temp.rpc('coord', format('select regional_alert_add_stations(%L, %L::jsonb)::text', :'alert_e', jsonb_build_array(pg_temp.item(:'S1', 'roja', array['comun'])))) ->> 'message') like '%ya está en esta convocatoria%');
select pg_temp.call('coord', 'regional_alert_issue', :'alert_e') as _r \gset
select t.ok('el coordinador emite el borrador y recién ahí salen los avisos', (:'_r'::jsonb ->> 'status') = 'activa'
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_e' and kind = 'emision') = 1);
select t.ok('una convocatoria emitida no pierde cuarteles', (pg_temp.call('coord', 'regional_alert_remove_station', pg_temp.st(:'alert_e', 'Villa del Rosario')::text) ->> 'message') like '%no pierde cuarteles%');
select pg_temp.rpc('coord', format('select regional_alert_update(%L, %L::jsonb)::text', :'alert_e', '{"description": "Borrador de prueba (ampliado)", "reference_point": "Camino viejo"}')) as _r \gset
select t.ok('se modifica la descripción: queda el antes y el después y los cuarteles reciben aviso', (:'_r'::jsonb ->> 'changed')::boolean
  and (select count(*) from regional_alert_events where alert_id = :'alert_e' and event_type = 'convocatoria_modificada' and (old_value ->> 'descripcion') = 'Borrador de prueba' and (new_value ->> 'descripcion') = 'Borrador de prueba (ampliado)') = 1
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_e' and kind = 'actualizacion') = 1);
select t.ok('una edición con la versión vieja no pisa', (pg_temp.rpc('coord', format('select regional_alert_update(%L, %L::jsonb, 1)::text', :'alert_e', '{"description": "Pisada"}')) ->> 'message') like '%cambió mientras%');
select t.ok('el receptor no cambia los datos', (pg_temp.rpc('comun', format('select regional_alert_update(%L, %L::jsonb)::text', :'alert_e', '{"description": "Mía"}')) ->> 'error') = '42501');
select pg_temp.rpc('coord', format('select regional_alert_set_receivers(%L, %L::uuid[])::text', pg_temp.st(:'alert_e', 'Villa del Rosario'), array[t.prof('comun'), t.prof('cargas1')])) as _r \gset
select t.ok('el coordinador agrega un receptor del cuartel: recibe el aviso al instante', (:'_r'::jsonb ->> 'added')::int = 1
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_e' and kind = 'receptor_agregado' and profile_id = t.prof('cargas1')) = 1);
select t.ok('no se puede dejar un cuartel sin receptores', (pg_temp.rpc('coord', format('select regional_alert_set_receivers(%L, %L::uuid[])::text', pg_temp.st(:'alert_e', 'Villa del Rosario'), '{}'::uuid[])) ->> 'message') like '%al menos un receptor%');
select t.ok('no se puede agregar a un receptor de otro cuartel', (pg_temp.rpc('coord', format('select regional_alert_set_receivers(%L, %L::uuid[])::text', pg_temp.st(:'alert_e', 'Villa del Rosario'), array[t.prof('comun'), t.prof('jefe')])) ->> 'message') like '%no puede ser receptor%');
select pg_temp.rpc('coord', format('select regional_alert_set_receivers(%L, %L::uuid[])::text', pg_temp.st(:'alert_e', 'Villa del Rosario'), array[t.prof('comun')])) as _r \gset
select pg_temp.as_user('cargas1', format('select count(*)::text from regional_alerts where id = %L', :'alert_e')) as _v \gset
select t.ok('el receptor sacado deja de ver la convocatoria', (:'_r'::jsonb ->> 'ok')::boolean and :'_v' = 'ok:0'
  and (select count(*) from regional_alert_events where alert_id = :'alert_e' and event_type = 'receptores_modificados') = 2);
select pg_temp.new_alert('coord', 'real', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun'])), false, 'Borrador a descartar') as _r1 \gset
select pg_temp.call('coord', 'regional_alert_finalize', (:'_r1'::jsonb ->> 'id'), 'Creada por error') as _r2 \gset
select t.ok('un borrador se puede descartar sin avisar: queda archivado', (:'_r1'::jsonb ->> 'status') = 'borrador' and (:'_r2'::jsonb ->> 'status') = 'archivada'
  and not exists (select 1 from regional_alert_push_attempts where alert_id = (:'_r1'::jsonb ->> 'id')::uuid));
select pg_temp.rpc('coord', format('select regional_alert_set_station_receivers(%L, %L::uuid[])::text', :'S1', array[t.prof('comun'), t.prof('jefe')])) as _r \gset
select t.ok('solo una persona de la configuración puede ser receptor fuera del cuartel: se marca como excepción', (:'_r'::jsonb ->> 'ok')::boolean
  and (select outside_station from regional_alert_station_receivers where station_id = :'S1' and profile_id = t.prof('jefe'))
  and not (select outside_station from regional_alert_station_receivers where station_id = :'S1' and profile_id = t.prof('comun')));

select '== 15. Simulacros';
select t.ok('quien recibe y el delegado no inician simulacros', (pg_temp.new_alert('comun', 'simulacro', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun']))) ->> 'error') = '42501'
  and (pg_temp.new_alert('deleg', 'simulacro', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun']))) ->> 'error') = '42501');
select pg_temp.rpc('coord', format('select regional_alert_create(%L::jsonb)::text', jsonb_build_object('kind', 'simulacro', 'description', 'Ejercicio regional de movilización', 'requesting_station_name', 'Coordinación',
  'stations', jsonb_build_array(jsonb_build_object('station_id', :'S1', 'level', 'amarilla', 'all_members', true), jsonb_build_object('station_id', :'S2', 'level', 'roja', 'receivers', jsonb_build_array(t.prof('jefe'), t.prof('comun'))))))) as r \gset
select (:'r'::jsonb ->> 'id') as alert_s \gset
select t.ok('el simulacro lleva su propio código (SIM-año-0001)', (:'r'::jsonb ->> 'code') ~ '^SIM-[0-9]{4}-0001$' and (select kind = 'simulacro' from regional_alerts where id = :'alert_s'));
select t.ok('"todo el cuartel" suma a todos sus miembros (sin invitados); una persona de otro cuartel entra marcada', (select count(*) from regional_alert_receivers where alert_station_id = pg_temp.st(:'alert_s', 'Villa del Rosario')) = 3
  and (select count(*) from regional_alert_receivers where alert_station_id = pg_temp.st(:'alert_s', 'Río Segundo') and outside_station) = 1);
select pg_temp.call('comun', 'regional_alert_acknowledge', pg_temp.st(:'alert_s', 'Villa del Rosario')::text) as _r \gset
select t.ok('el simulacro sigue el mismo circuito: confirmar y salir', (:'_r'::jsonb ->> 'state') = 'preparando');
select t.ok('la lista separa real y simulacro', (select count(*) from jsonb_array_elements(pg_temp.call('coord', 'regional_alert_list', 'simulacro', 'false')) e) = 1
  and not exists (select 1 from jsonb_array_elements(pg_temp.call('coord', 'regional_alert_list', 'real', 'false')) e where e ->> 'kind' = 'simulacro')
  and not exists (select 1 from jsonb_array_elements(pg_temp.call('coord', 'regional_alert_list', 'simulacro', 'false')) e where e ->> 'kind' = 'real'));
select pg_temp.as_service('select regional_alert_claim_attempts(500)::text') as claimed \gset
select t.ok('el despachador recibe cada aviso del simulacro marcado como simulacro', exists (select 1 from jsonb_array_elements(substring(:'claimed' from 4)::jsonb) e where e #>> '{alert,kind}' = 'simulacro')
  and not exists (select 1 from jsonb_array_elements(substring(:'claimed' from 4)::jsonb) e where e ->> 'alert_id' = :'alert_s' and e #>> '{alert,kind}' <> 'simulacro'));
select pg_temp.call('coord', 'regional_alert_finalize', :'alert_s', 'Ejercicio terminado') as _r \gset
select t.ok('el coordinador finaliza el simulacro sin tocar las alertas reales abiertas', (:'_r'::jsonb ->> 'ok')::boolean and (select status from regional_alerts where id = :'alert_n') = 'activa');

select '== 15b. Simulacro rápido y ubicación simplificada (sin coordenadas)';
-- Es exactamente lo que arma la pantalla del simulacro rápido: escenario predefinido, roja directa, coordenadas nulas y sin enlace.
select pg_temp.rpc('coord', format('select regional_alert_create(%L::jsonb)::text', jsonb_build_object('kind', 'simulacro',
  'description', 'Simulacro de convocatoria regional — IIFF en Villa del Rosario', 'requesting_station_id', null, 'requesting_station_name', 'Coordinación Regional',
  'collaboration_needed', 'Ejercicio de comunicación. Es solo un ejercicio: no se debe movilizar ningún recurso real.', 'reference_point', 'Villa del Rosario',
  'latitude', null, 'longitude', null, 'stations', jsonb_build_array(jsonb_build_object('station_id', :'S2', 'level', 'roja'))))) as r \gset
select (:'r'::jsonb ->> 'id') as alert_q \gset
select t.ok('el simulacro rápido se crea sin ubicación: sin enlace y con las coordenadas nulas', (:'r'::jsonb ->> 'code') ~ '^SIM-[0-9]{4}-[0-9]{4}$'
  and (select kind = 'simulacro' and latitude is null and longitude is null and location_url is null and reference_point = 'Villa del Rosario' and requesting_station_name = 'Coordinación Regional' from regional_alerts where id = :'alert_q'));
select t.ok('en roja directa, igual que una real: marcada, con sus receptores y aviso de emisión', (select direct_red and level = 'roja' and state = 'pendiente' from regional_alert_stations where id = pg_temp.st(:'alert_q', 'Río Segundo'))
  and (select count(*) from regional_alert_push_attempts where alert_id = :'alert_q' and kind = 'emision' and level = 'roja') >= 1);
select pg_temp.call('jefe', 'regional_alert_acknowledge', pg_temp.st(:'alert_q', 'Río Segundo')::text) as _rq \gset
select t.ok('el simulacro rápido en roja directa sigue exigiendo la ficha rápida antes de salir', (:'_rq'::jsonb ->> 'state') = 'roja_recibida'
  and (pg_temp.call('jefe', 'regional_alert_mark_moving', pg_temp.st(:'alert_q', 'Río Segundo')::text) ->> 'message') like 'Antes de salir%');
select t.ok('y no se mezcla con las reales: la lista de reales no lo trae y la de simulacros sí', not exists (select 1 from jsonb_array_elements(pg_temp.call('coord', 'regional_alert_list', 'real', 'false')) e where e ->> 'id' = :'alert_q')
  and exists (select 1 from jsonb_array_elements(pg_temp.call('coord', 'regional_alert_list', 'simulacro', 'false')) e where e ->> 'id' = :'alert_q'));
-- Una convocatoria real con el enlace y sin coordenadas (lo que carga ahora la persona) y con un enlace que trae coordenadas por dentro.
select pg_temp.rpc('coord', format('select regional_alert_create(%L::jsonb, false)::text', jsonb_build_object('description', 'Incendio en zona rural', 'requesting_station_name', 'Cuartel Solicitante',
  'location_url', 'https://maps.app.goo.gl/AbCdEf123', 'latitude', null, 'longitude', null, 'stations', jsonb_build_array(jsonb_build_object('station_id', :'S1', 'level', 'amarilla', 'receivers', jsonb_build_array(t.prof('comun'))))))) as r2 \gset
select (:'r2'::jsonb ->> 'id') as alert_l \gset
select t.ok('una convocatoria real guarda solo el enlace: sin coordenadas, sin referencia', (select location_url = 'https://maps.app.goo.gl/AbCdEf123' and latitude is null and longitude is null and reference_point is null from regional_alerts where id = :'alert_l'));
select pg_temp.rpc('coord', format('select regional_alert_update(%L, %L::jsonb)::text', :'alert_l', jsonb_build_object('location_url', 'https://www.google.com/maps?q=-31.62,-63.41', 'latitude', -31.62, 'longitude', -63.41))) as _ru \gset
select t.ok('si el enlace trae coordenadas fiables se guardan por dentro (y la edición queda auditada)', (select latitude = -31.62 and longitude = -63.41 from regional_alerts where id = :'alert_l') and (:'_ru'::jsonb ->> 'ok')::boolean);
select pg_temp.rpc('coord', format('select regional_alert_update(%L, %L::jsonb)::text', :'alert_l', jsonb_build_object('location_url', '', 'latitude', null, 'longitude', null))) as _rc \gset
select t.ok('quitar el enlace deja la ubicación vacía y coherente (coordenadas nulas en pareja)', (select location_url is null and latitude is null and longitude is null from regional_alerts where id = :'alert_l') and (:'_rc'::jsonb ->> 'ok')::boolean);
select t.ok('las coordenadas siguen sin poder guardarse a medias', (pg_temp.rpc('coord', format('select regional_alert_update(%L, %L::jsonb)::text', :'alert_l', jsonb_build_object('latitude', -31.62))) ->> 'error') = '23514');

select '== 16. Informes y permisos de 24 horas';
select pg_temp.new_alert('admin', 'real', jsonb_build_array(pg_temp.item(:'S1', 'roja', array['cargas1'])), true, 'Incendio de vivienda') as r \gset
select (:'r'::jsonb ->> 'id') as alert_f \gset
select t.ok('el informe no existe mientras la convocatoria está abierta', (pg_temp.call('coord', 'regional_alert_report_view', :'alert_f') ->> 'message') like '%cuando la convocatoria se finaliza%');
select pg_temp.call('cargas1', 'regional_alert_acknowledge', pg_temp.st(:'alert_f', 'Villa del Rosario')::text) as r \gset
select pg_temp.rpc('cargas1', format('select regional_alert_save_sheet(%L, %L::jsonb)::text', pg_temp.st(:'alert_f', 'Villa del Rosario'), '[{"vehicle_id":"b0000000-0000-4000-8000-000000000001","personnel_count":4,"equipment":"Equipo de entrada","responsible_name":"Cabo Ruiz"}]')) as r \gset
select pg_temp.call('cargas1', 'regional_alert_mark_moving', pg_temp.st(:'alert_f', 'Villa del Rosario')::text) as r \gset
select pg_temp.call('cargas1', 'regional_alert_confirm_return', pg_temp.st(:'alert_f', 'Villa del Rosario')::text) as r \gset
select pg_temp.call('admin', 'regional_alert_finalize', :'alert_f', 'Resuelto') as r \gset
select t.ok('la finalización con todo retornado archiva la convocatoria', (select status from regional_alerts where id = :'alert_f') = 'archivada');
select pg_temp.call('coord', 'regional_alert_report_view', :'alert_f') as _r1 \gset
select pg_temp.call('admin', 'regional_alert_report_download', :'alert_f', 'pdf') as _r2 \gset
select t.ok('el coordinador e Informática ven y descargan siempre; cada vista y descarga se registra', (:'_r1'::jsonb #>> '{alert,code}') ~ '^AR-' and (:'_r2'::jsonb #>> '{alert,code}') ~ '^AR-'
  and (select count(*) from regional_alert_events where alert_id = :'alert_f' and event_type = 'informe_consultado') = 1
  and (select count(*) from regional_alert_events where alert_id = :'alert_f' and event_type = 'informe_descargado') = 1);
select pg_temp.call('coord', 'regional_alert_report_view', :'alert_f') as rep \gset
select t.ok('el informe trae cuarteles, fichas, totales, respuesta y línea de tiempo completos', jsonb_array_length(:'rep'::jsonb -> 'stations') = 1 and (:'rep'::jsonb #>> '{totals,moved_personnel}') = '4' and (:'rep'::jsonb #>> '{totals,moved_water_liters}') = '3000'
  and (:'rep'::jsonb #>> '{stations,0,red_response_seconds}') is not null and jsonb_array_length(:'rep'::jsonb -> 'timeline') >= 6 and (:'rep'::jsonb #>> '{stations,0,units,0,responsible_name}') = 'Cabo Ruiz'
  and (:'rep'::jsonb #>> '{alert,finalize_reason}') = 'Resuelto');
select t.ok('el delegado solo ve el informe de lo que él creó (ahora no es delegado de F)', (pg_temp.call('deleg', 'regional_alert_report_view', :'alert_f') ->> 'error') = '42501');
select t.ok('un cuartel no ve el informe sin permiso', (pg_temp.call('cargas1', 'regional_alert_report_view', :'alert_f') ->> 'error') = '42501' and (pg_temp.call('cargas1', 'regional_alert_report_download', :'alert_f') ->> 'error') = '42501');
select t.ok('recién finalizada, el receptor todavía la ve (para leer el aviso de levantamiento)', (pg_temp.as_user('cargas1', format('select count(*)::text from regional_alerts where id = %L', :'alert_f')) = 'ok:1'));
update regional_alerts set finalized_at = now() - interval '25 hours' where id = :'alert_f';
select t.ok('después de 24 horas, el receptor no ve la convocatoria, pero sí figura en su historial', (pg_temp.as_user('cargas1', format('select count(*)::text from regional_alerts where id = %L', :'alert_f')) = 'ok:0')
  and (select count(*) from jsonb_array_elements(pg_temp.call('cargas1', 'regional_alert_my_history')) e where e ->> 'alert_id' = :'alert_f' and not (e ->> 'can_view')::boolean) = 1);
select t.ok('quien no participó no puede pedir el informe', (pg_temp.call('sinrol', 'regional_alert_report_request_access', :'alert_f') ->> 'error') = '42501' and (pg_temp.call('rec3', 'regional_alert_report_request_access', :'alert_f') ->> 'error') = '42501'
  and (pg_temp.call('jefe', 'regional_alert_report_request_access', :'alert_f') ->> 'error') = '42501');
select pg_temp.call('cargas1', 'regional_alert_report_request_access', :'alert_f', 'Para el acta del cuartel') as _r1 \gset
select pg_temp.call('cargas1', 'regional_alert_report_request_access', :'alert_f') as _r2 \gset
select t.ok('un cuartel que participó puede pedirlo; una sola solicitud pendiente', (:'_r1'::jsonb ->> 'ok')::boolean and (:'_r2'::jsonb ->> 'message') like '%pendiente%');
select t.ok('la solicitud la ven la Coordinación y quien la hizo, no otros', jsonb_array_length(pg_temp.call('coord', 'regional_alert_report_access_list')) = 1 and jsonb_array_length(pg_temp.call('cargas1', 'regional_alert_report_access_list')) = 1
  and jsonb_array_length(pg_temp.call('comun', 'regional_alert_report_access_list')) = 0 and jsonb_array_length(pg_temp.call('deleg', 'regional_alert_report_access_list')) = 0);
select t.ok('quien recibe no se otorga el acceso', (pg_temp.rpc('cargas1', format('select regional_alert_report_grant(%L, %L, %L)::text', :'alert_f', t.prof('cargas1'), 'ambos')) ->> 'error') = '42501');
select pg_temp.rpc('coord', format('select regional_alert_report_grant(%L, %L, %L)::text', :'alert_f', t.prof('cargas1'), 'ver')) as _r \gset
select t.ok('la Coordinación otorga solo "ver" por 24 horas', (:'_r'::jsonb ->> 'ok')::boolean
  and (select status = 'otorgado' and can_view and not can_download and expires_at = decided_at + interval '24 hours' and decided_by_name = 'coord' from regional_alert_report_access where alert_id = :'alert_f' and requested_by = t.prof('cargas1')));
select pg_temp.call('cargas1', 'regional_alert_report_view', :'alert_f') as _r1 \gset
select pg_temp.call('cargas1', 'regional_alert_report_download', :'alert_f') as _r2 \gset
select t.ok('con "ver" puede ver y no descargar', (:'_r1'::jsonb #>> '{alert,code}') ~ '^AR-' and (:'_r2'::jsonb ->> 'error') = '42501'
  and (select count(*) from regional_alert_events where alert_id = :'alert_f' and event_type = 'informe_consultado' and actor_name = 'cargaS1') = 1);
select t.ok('no puede ver el informe de otra convocatoria', (pg_temp.call('cargas1', 'regional_alert_report_view', :'alert_a') ->> 'error') = '42501');
update regional_alert_report_access set expires_at = now() - interval '1 second' where alert_id = :'alert_f';
select t.ok('a las 24 horas el permiso vence solo', (pg_temp.call('cargas1', 'regional_alert_report_view', :'alert_f') ->> 'error') = '42501');
select pg_temp.call('cargas1', 'regional_alert_report_request_access', :'alert_f') as _r1 \gset
select pg_temp.rpc('coord', format('select regional_alert_report_grant(%L, %L, %L)::text', :'alert_f', t.prof('cargas1'), 'ambos')) as _r2 \gset
select pg_temp.call('cargas1', 'regional_alert_report_download', :'alert_f', 'csv') as _r3 \gset
select t.ok('puede volver a pedirlo y recibir "descargar" o "ambos"', (:'_r1'::jsonb ->> 'ok')::boolean and (:'_r2'::jsonb ->> 'ok')::boolean and (:'_r3'::jsonb #>> '{alert,code}') ~ '^AR-'
  and (select count(*) from regional_alert_events where alert_id = :'alert_f' and event_type = 'informe_descargado' and actor_name = 'cargaS1') = 1);
select t.ok('la Coordinación otorga directo a quien participó y rechaza solicitudes', (pg_temp.rpc('admin', format('select regional_alert_report_grant(%L, %L, %L)::text', :'alert_f', t.prof('cargas1'), 'descargar')) ->> 'ok')::boolean
  and (pg_temp.rpc('coord', format('select regional_alert_report_grant(%L, %L, %L)::text', :'alert_f', t.prof('sinrol'), 'ver')) ->> 'message') like '%participó%');
select pg_temp.call('coord', 'regional_alert_finalize', :'alert_d', 'Cierre') as _r1 \gset
select pg_temp.call('deleg', 'regional_alert_report_view', :'alert_d') as _r2 \gset
select t.ok('el delegado ve el informe de una convocatoria que él creó', (:'_r1'::jsonb ->> 'ok')::boolean and (:'_r2'::jsonb #>> '{alert,code}') ~ '^AR-'
  and (pg_temp.call('deleg', 'regional_alert_report_view', :'alert_a') ->> 'error') = '42501');
select t.ok('el coordinador de otra Regional no ve informes ajenos', (pg_temp.call('coord2', 'regional_alert_report_view', :'alert_f') ->> 'error') = '42501');

select '== 17. Despachador de avisos';
select t.ok('el despachador solo corre con la clave de servicio', pg_temp.as_user('admin', 'select regional_alert_claim_attempts(5)::text') like 'ERR:42501%' and pg_temp.as_user(null, 'select regional_alert_ack_attempt(''abcdefghijklmnopqrstuvwxyz'')::text') like 'ERR:42501%'
  and pg_temp.as_service('select regional_alerts_run()::text') like 'ok:%');
update regional_alert_push_attempts set status = 'omitido' where status in ('pendiente', 'enviando');
select pg_temp.new_alert('coord', 'real', jsonb_build_array(pg_temp.item(:'S1', 'amarilla', array['comun', 'cargas1'])), true, 'Tormenta con árboles caídos') as r \gset
select (:'r'::jsonb ->> 'id') as alert_g \gset
select pg_temp.as_service('select regional_alert_claim_attempts(1)::text') as r \gset
select t.ok('reclama de a un aviso con todo lo necesario para armar la notificación, sin claves', jsonb_array_length(substring(:'r' from 4)::jsonb) = 1 and (substring(:'r' from 4)::jsonb #>> '{0,alert,code}') ~ '^AR-' and (substring(:'r' from 4)::jsonb #>> '{0,station,name}') = 'Villa del Rosario'
  and (substring(:'r' from 4)::jsonb #>> '{0,kind}') = 'emision' and (substring(:'r' from 4)::jsonb #>> '{0,ack_token}') ~ '^[0-9a-f]{32}$' and (substring(:'r' from 4)::jsonb #>> '{0,alert,kind}') = 'real');
select substring(:'r' from 4)::jsonb #>> '{0,attempt_id}' as att1, substring(:'r' from 4)::jsonb #>> '{0,ack_token}' as tok1 \gset
select pg_temp.as_service('select regional_alert_claim_attempts(10)::text') as r2 \gset
select t.ok('un segundo despachador no recibe el mismo aviso', jsonb_array_length(substring(:'r2' from 4)::jsonb) = 1 and (substring(:'r2' from 4)::jsonb #>> '{0,attempt_id}') <> :'att1');
select pg_temp.as_service(format('select regional_alert_finish_attempt(%L, %L, 1, 0, 410, %L)::text', :'att1', 'fallido', 'Gone')) as _r \gset
select t.ok('un fallo se reintenta; el aviso vuelve a quedar pendiente', :'_r' = 'ok:'
  and (select status = 'pendiente' and tries = 1 and http_status = 410 from regional_alert_push_attempts where id = :'att1'::uuid));
select pg_temp.as_service('select regional_alert_claim_attempts(10)::text') as r3 \gset
select t.ok('lo reclama de nuevo (intento 2)', exists (select 1 from jsonb_array_elements(substring(:'r3' from 4)::jsonb) e where e ->> 'attempt_id' = :'att1' and (e ->> 'tries')::int = 2));
select pg_temp.as_service(format('select regional_alert_finish_attempt(%L, %L, 2, 2, 201, null)::text', :'att1', 'enviado')) as _r \gset
select t.ok('al terminar bien queda "enviado" con las cuentas y sin datos sensibles', :'_r' = 'ok:'
  and (select status = 'enviado' and sent_at is not null and subscriptions_count = 2 and sent_count = 2 from regional_alert_push_attempts where id = :'att1'::uuid));
select processed_at is null as _np from regional_alert_push_attempts where id = :'att1'::uuid \gset
select pg_temp.as_service(format('select regional_alert_ack_attempt(%L)::text', :'tok1')) as _a1 \gset
select pg_temp.as_service(format('select regional_alert_ack_attempt(%L)::text', :'tok1')) as _a2 \gset
select pg_temp.as_service('select regional_alert_ack_attempt(''corto'')::text') as _a3 \gset
select t.ok('"enviado" no es "procesado": el dispositivo lo confirma aparte con su token, una sola vez', :'_np' = 't' and :'_a1' = 'ok:true' and :'_a2' = 'ok:false' and :'_a3' = 'ok:false'
  and (select processed_at is not null from regional_alert_push_attempts where id = :'att1'::uuid));
select t.ok('un estado inventado se rechaza', pg_temp.as_service(format('select regional_alert_finish_attempt(%L, %L)::text', :'att1', 'ok')) like 'ERR:22023%');
update regional_alert_push_attempts set claimed_at = now() - interval '3 minutes' where status = 'enviando';
select pg_temp.as_service('select regional_alert_claim_attempts(10)::text') as r4 \gset
select t.ok('un aviso trabado por más de 2 minutos lo toma otro despachador', jsonb_array_length(substring(:'r4' from 4)::jsonb) >= 1);
select count(*) as _pend_antes from regional_alert_push_attempts where alert_id = :'alert_g' and status = 'pendiente' and kind in ('emision', 'repeticion') \gset
select pg_temp.call('comun', 'regional_alert_acknowledge', pg_temp.st(:'alert_g', 'Villa del Rosario')::text) as _ackg \gset
select pg_temp.as_service('select regional_alert_claim_attempts(50)::text') as r5 \gset
select t.ok('lo que ya no corresponde (el cuartel confirmó) no se manda', (:'_ackg'::jsonb ->> 'ok')::boolean
  and not exists (select 1 from jsonb_array_elements(substring(:'r5' from 4)::jsonb) e where e ->> 'alert_id' = :'alert_g' and e ->> 'kind' in ('emision', 'repeticion')));
select t.ok('cada intento queda registrado con su estado y su cantidad de intentos', (select count(*) from regional_alert_push_attempts where alert_id = :'alert_g') >= 3
  and not exists (select 1 from regional_alert_push_attempts where length(error_message) > 500));

select '== 18. Registros: auditoría y no modificación';
select t.ok('todo hecho importante queda en la auditoría general, que solo lee Informática', (select count(*) from audit_logs where action like 'regional_alert_%') > 40
  and (pg_temp.as_user('admin', 'select (count(*) > 0)::text from audit_logs where action like ''regional_alert_%''') = 'ok:true')
  and (pg_temp.as_user('coord', 'select count(*)::text from audit_logs where action like ''regional_alert_%''') = 'ok:0'));
select t.ok('cada evento lleva quién, cuándo y qué estado cambió', not exists (select 1 from regional_alert_events where actor_name is null or created_at is null or event_type is null)
  and exists (select 1 from regional_alert_events where event_type = 'amarilla_recibida' and old_state = 'pendiente' and new_state = 'preparando'));
select t.ok('el sistema (despachador) figura como "Sistema", no como una persona', exists (select 1 from regional_alert_events where event_type = 'sin_respuesta' and actor_name = 'Sistema' and actor_profile_id is null));
select t.ok('las funciones nuevas no son ejecutables por anon', not exists (select 1 from information_schema.routine_privileges where grantee in ('anon', 'PUBLIC') and routine_name like 'regional_alert%' and privilege_type = 'EXECUTE')
  and not exists (select 1 from information_schema.routine_privileges where grantee in ('anon', 'PUBLIC') and routine_name like 'ra\_%' and privilege_type = 'EXECUTE'));
select t.ok('ninguna tabla del módulo permite escribir a authenticated ni a anon', not exists (select 1 from information_schema.role_table_grants where table_name like 'regional_alert%' and grantee in ('anon', 'authenticated') and privilege_type <> 'SELECT'));
select t.ok('toda tabla del módulo tiene RLS y al menos una política', not exists (select 1 from pg_tables tb where tb.schemaname = 'public' and tb.tablename like 'regional_alert%' and (not tb.rowsecurity or not exists (select 1 from pg_policies p where p.tablename = tb.tablename))));

select '== 19. El módulo no rompe lo existente';
select t.ok('el rol nuevo existe y no se pierde ninguno de los anteriores', (select count(*) from unnest(enum_range(null::role_key)) r where r::text in ('informatica_r4', 'integrante_informatica', 'secretario_regional', 'presidente_cuartel', 'usuario_carga_cuartel', 'invitado', 'coordinador_regional')) = 7);
select t.ok('"Alertas Regionales" se puede nombrar en un aviso de actualización y lleva a su pantalla', 'Alertas Regionales' = any (release_modules()) and release_module_route('Alertas Regionales') = '/alertas-regionales' and release_module_route('Documentos') = '/documentos');
select t.ok('se programó la tarea de avisos', not exists (select 1 from pg_namespace where nspname = 'cron') or exists (select 1 from cron.job where jobname = 'siger4-regional-alerts'));

rollback;
