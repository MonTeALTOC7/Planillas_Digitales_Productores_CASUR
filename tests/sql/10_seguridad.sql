\o /dev/null
-- Pruebas de seguridad y de numeración. Cualquier fallo aborta con ERROR (psql -v ON_ERROR_STOP=1).
-- Usuarios: admin, digitador, intruso (sesión válida pero sin membresía). Trabajadores SINTÉTICOS.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@prueba.invalid'),
  ('00000000-0000-0000-0000-00000000000d', 'digitador@prueba.invalid'),
  ('00000000-0000-0000-0000-0000000000ff', 'intruso@prueba.invalid');
insert into public.miembros (user_id, rol) values
  ('00000000-0000-0000-0000-00000000000a', 'admin'),
  ('00000000-0000-0000-0000-00000000000d', 'digitador');
insert into public.trabajadores (codigo, codigo_corto, nombre_completo, nombre_planilla) values
  ('2-090101', '', 'ana lucia prueba alfa', 'ana alfa'),
  ('2-001113', '', 'MARCOS ALBERTO OMEGA RHO', 'MARCOS RHO');

create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'FALLO: %', msg; end if;
  raise notice 'PASS  %', msg;
end $$;

-- Código corto derivado y normalización
select pg_temp.ok((select codigo_corto from public.trabajadores where codigo = '2-001113') = '1113', 'Código corto 2-001113 → 1113 (texto, sin ceros iniciales)');
select pg_temp.ok((select nombre_planilla from public.trabajadores where codigo = '2-090101') = 'ANA ALFA', 'Nombres normalizados en mayúsculas');

-- 1. anon no ve nada
set role anon;
do $$ begin
  perform 1 from public.trabajadores;
  raise exception 'FALLO: anon pudo leer trabajadores';
exception when insufficient_privilege then raise notice 'PASS  anon sin acceso a trabajadores (permiso denegado)';
end $$;
do $$ begin
  perform public.asignar_consecutivo(gen_random_uuid());
  raise exception 'FALLO: anon pudo asignar consecutivo';
exception when insufficient_privilege then raise notice 'PASS  anon no puede ejecutar asignar_consecutivo';
end $$;
reset role;

-- 2. Usuario autenticado sin membresía: 0 filas y sin asignación
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ff';
select pg_temp.ok((select count(*) from public.trabajadores) = 0, 'Usuario sin membresía no ve trabajadores (RLS)');
select pg_temp.ok((select count(*) from public.remesas) = 0, 'Usuario sin membresía no ve remesas');
do $$ begin
  perform public.asignar_consecutivo(gen_random_uuid());
  raise exception 'FALLO: intruso obtuvo consecutivo';
exception when insufficient_privilege then raise notice 'PASS  Usuario sin membresía no obtiene consecutivos';
end $$;
do $$ begin
  insert into public.trabajadores (codigo, codigo_corto, nombre_completo, nombre_planilla) values ('2-099999', '', 'XXX YYY ZZZ', 'XXX ZZZ');
  raise exception 'FALLO: intruso insertó trabajador';
exception when insufficient_privilege then raise notice 'PASS  Usuario sin membresía no inserta trabajadores';
end $$;

-- 3. Digitador: lee, no modifica catálogo, no borra
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select pg_temp.ok((select count(*) from public.trabajadores) = 2, 'Digitador lee el catálogo (2 sintéticos)');
select pg_temp.ok((select count(*) from public.miembros) = 1, 'Digitador solo ve su propia membresía');
do $$ begin
  insert into public.trabajadores (codigo, codigo_corto, nombre_completo, nombre_planilla) values ('2-099998', '', 'XXX YYY ZZZ', 'XXX ZZZ');
  raise exception 'FALLO: digitador insertó trabajador';
exception when insufficient_privilege then raise notice 'PASS  Digitador no agrega trabajadores';
end $$;
update public.trabajadores set nombre_planilla = 'CAMBIO' where codigo = '2-090101';
select pg_temp.ok((select nombre_planilla from public.trabajadores where codigo = '2-090101') = 'ANA ALFA', 'Digitador no modifica trabajadores (0 filas afectadas)');
do $$ begin
  delete from public.trabajadores;
  raise exception 'FALLO: se pudo borrar';
exception when insufficient_privilege then raise notice 'PASS  Nadie puede borrar trabajadores (sin privilegio DELETE)';
end $$;
do $$ begin
  update public.remesas set ultimo_numero = 1;
  raise exception 'FALLO: digitador modificó remesa';
exception when insufficient_privilege then raise notice 'PASS  Las remesas no se modifican directamente';
end $$;
do $$ begin
  insert into public.miembros (user_id, rol) values ('00000000-0000-0000-0000-0000000000ff', 'admin');
  raise exception 'FALLO: autoasignación de membresía';
exception when insufficient_privilege then raise notice 'PASS  Nadie puede darse membresía desde la aplicación';
end $$;

-- 4. Consecutivos: A180112 = página 200, A180113 = 201; idempotencia
select pg_temp.ok((select numero || '/' || pagina from public.asignar_consecutivo('11111111-1111-1111-1111-111111111111', 'pc')) = 'A180112/200', 'Primer consecutivo A180112, página 200');
select pg_temp.ok((select numero || '/' || pagina from public.asignar_consecutivo('11111111-1111-1111-1111-111111111111', 'pc')) = 'A180112/200', 'Reintento de la misma planilla devuelve el mismo número (idempotente)');
select pg_temp.ok((select numero || '/' || pagina from public.asignar_consecutivo('22222222-2222-2222-2222-222222222222', 'tel')) = 'A180113/201', 'Siguiente consecutivo A180113, página 201');
select public.marcar_consecutivo('A180113', 'anulado');
select pg_temp.ok((select numero from public.asignar_consecutivo(gen_random_uuid())) = 'A180114', 'Anular no libera el número: siguiente A180114');
select public.marcar_consecutivo('A180114', 'eliminado');
select pg_temp.ok((select numero from public.asignar_consecutivo(gen_random_uuid())) = 'A180115', 'Eliminar no libera el número: siguiente A180115');

-- 5. Registro de números usados en modo local
select pg_temp.ok(
  (select (r ->> 'registrados')::int = 2 and jsonb_array_length(r -> 'conflictos') = 1 and (r ->> 'fuera_de_remesa')::int = 1
   from public.registrar_consecutivos_locales('[{"numero":"A180120","planilla_uid":"33333333-3333-3333-3333-333333333333"},{"numero":"A180121"},{"numero":"A180112","planilla_uid":"44444444-4444-4444-4444-444444444444"},{"numero":"A179950"}]'::jsonb) r),
  'Registro de números locales: 2 nuevos, 1 conflicto (A180112 ya asignado), 1 fuera de remesa');
select pg_temp.ok((select numero from public.asignar_consecutivo(gen_random_uuid())) = 'A180122', 'Tras registrar locales hasta A180121, el servidor continúa en A180122');

-- 6. Digitador no registra remesas
do $$ begin
  perform public.registrar_remesa('A', 190000, 1, 500);
  raise exception 'FALLO: digitador registró remesa';
exception when insufficient_privilege then raise notice 'PASS  Solo administradores registran remesas';
end $$;

-- 7. Agotamiento: llevar la remesa al final (como superusuario, solo para la prueba)
reset role;
update public.remesas set ultimo_numero = 180411 where id = 'A180112';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select pg_temp.ok((select numero || '/' || pagina from public.asignar_consecutivo(gen_random_uuid())) = 'A180412/500', 'Último consecutivo A180412 = página 500');
do $$ begin
  perform public.asignar_consecutivo(gen_random_uuid());
  raise exception 'FALLO: se asignó después de agotar la remesa';
exception when raise_exception then
  if sqlerrm like 'REMESA_AGOTADA%' then raise notice 'PASS  Remesa agotada: se bloquea la asignación (%)', sqlerrm; else raise; end if;
end $$;

-- 8. Administrador: catálogo y nueva remesa
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into public.trabajadores (codigo, codigo_corto, nombre_completo, nombre_planilla) values ('2-090102', '', 'BRUNO JOSE PRUEBA BETA', 'BRUNO BETA');
update public.trabajadores set activo = false where codigo = '2-090101';
select pg_temp.ok((select version from public.trabajadores where codigo = '2-090101') = 2 and (select actualizado_por from public.trabajadores where codigo = '2-090101') = '00000000-0000-0000-0000-00000000000a', 'Administrador edita el catálogo con versión y autor');
do $$ begin
  perform public.registrar_remesa('A', 180300, 1, 500);
  raise exception 'FALLO: remesa superpuesta aceptada';
exception when raise_exception then raise notice 'PASS  Nueva remesa que reutiliza números se rechaza (%)', sqlerrm;
end $$;
select pg_temp.ok((select id from public.registrar_remesa('A', 180413, 1, 500, 'Segunda remesa')) = 'A180413', 'Administrador registra la remesa A180413');
select pg_temp.ok((select numero || '/' || pagina from public.asignar_consecutivo(gen_random_uuid())) = 'A180413/1', 'La nueva remesa continúa en A180413, página 1');
select pg_temp.ok((select count(*) from public.remesas) = 2 and (select count(*) from public.remesas where activa) = 1, 'Historial de remesas conservado (2) con una sola activa');
reset role;
