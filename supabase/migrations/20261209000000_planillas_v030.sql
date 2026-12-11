-- Planillas Digitales Productores CASUR · V0.3.0
-- Catálogo privado de trabajadores y asignación atómica de consecutivos.
--
-- Proyecto Supabase independiente (no reutiliza CASUR Visitas).
-- Reglas:
--   * RLS habilitado en todas las tablas expuestas; acceso solo para usuarios registrados en
--     public.miembros (la autorización NO usa user_metadata).
--   * Ninguna tabla se concede a anon. Las escrituras de consecutivos y remesas solo ocurren
--     mediante funciones security definer con search_path vacío.
--   * Los nombres de trabajadores NO están en este archivo: se cargan aparte (ver README).

create schema if not exists private;

-- ---------------------------------------------------------------------------------------------
-- Miembros autorizados
-- ---------------------------------------------------------------------------------------------
create table public.miembros (
  user_id uuid primary key references auth.users (id) on delete cascade,
  rol text not null check (rol in ('admin', 'digitador')),
  nombre text,
  creado timestamptz not null default now()
);
comment on table public.miembros is 'Usuarios autorizados. Se administra desde el editor SQL (no desde la aplicación).';

create or replace function private.es_miembro()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.miembros m where m.user_id = (select auth.uid()));
$$;

create or replace function private.es_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.miembros m where m.user_id = (select auth.uid()) and m.rol = 'admin');
$$;

revoke all on function private.es_miembro() from public, anon;
revoke all on function private.es_admin() from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.es_miembro() to authenticated;
grant execute on function private.es_admin() to authenticated;

alter table public.miembros enable row level security;
create policy miembros_ver_propio on public.miembros
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------------------
-- Catálogo de trabajadores
-- ---------------------------------------------------------------------------------------------
create table public.trabajadores (
  codigo text primary key check (codigo ~ '^[0-9]+(-[0-9]+)?$'),
  codigo_corto text not null,
  nombre_completo text not null check (length(btrim(nombre_completo)) between 3 and 120),
  nombre_planilla text not null check (length(btrim(nombre_planilla)) between 3 and 60),
  activo boolean not null default true,
  version integer not null default 1,
  actualizado timestamptz not null default now(),
  actualizado_por uuid
);
comment on table public.trabajadores is 'Catálogo institucional. Datos personales: acceso solo para miembros.';

-- Código de planilla derivado: sin prefijo «2-» ni ceros iniciales. Auditoría de cambios.
create or replace function private.trabajadores_normalizar()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.codigo := btrim(new.codigo);
  new.codigo_corto := regexp_replace(regexp_replace(new.codigo, '^[0-9]+-', ''), '^0+(?=[0-9])', '');
  new.nombre_completo := upper(btrim(new.nombre_completo));
  new.nombre_planilla := upper(btrim(new.nombre_planilla));
  new.actualizado := now();
  new.actualizado_por := (select auth.uid());
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;
create trigger trabajadores_normalizar
  before insert or update on public.trabajadores
  for each row execute function private.trabajadores_normalizar();

alter table public.trabajadores enable row level security;
create policy trabajadores_leer on public.trabajadores
  for select to authenticated
  using ((select private.es_miembro()));
create policy trabajadores_agregar on public.trabajadores
  for insert to authenticated
  with check ((select private.es_admin()));
create policy trabajadores_editar on public.trabajadores
  for update to authenticated
  using ((select private.es_admin()))
  with check ((select private.es_admin()));
-- Sin política de borrado: los trabajadores se desactivan, no se eliminan.

-- ---------------------------------------------------------------------------------------------
-- Remesas de formularios físicos
-- ---------------------------------------------------------------------------------------------
create table public.remesas (
  id text primary key,
  prefijo text not null check (prefijo ~ '^[A-Z]{1,3}$'),
  numero_inicial integer not null check (numero_inicial > 0),
  pagina_inicial integer not null check (pagina_inicial >= 1),
  total_paginas integer not null check (total_paginas >= pagina_inicial),
  ultimo_numero integer,
  activa boolean not null default false,
  nota text,
  registrada timestamptz not null default now(),
  registrada_por uuid,
  cerrada timestamptz,
  check (ultimo_numero is null or ultimo_numero >= numero_inicial - 1)
);
create unique index remesas_una_activa on public.remesas ((true)) where activa;
comment on column public.remesas.ultimo_numero is 'Último consecutivo asignado de la remesa (null = ninguno).';

alter table public.remesas enable row level security;
create policy remesas_leer on public.remesas
  for select to authenticated
  using ((select private.es_miembro()));

-- Remesa inicial: A180112 = página 200 de 500 (páginas 1–199 usadas antes de la aplicación).
insert into public.remesas (id, prefijo, numero_inicial, pagina_inicial, total_paginas, activa, nota)
values ('A180112', 'A', 180112, 200, 500, true, 'Remesa inicial. Páginas 1 a 199 utilizadas antes de la aplicación.');

-- ---------------------------------------------------------------------------------------------
-- Consecutivos asignados (no se reutilizan nunca)
-- ---------------------------------------------------------------------------------------------
create table public.consecutivos (
  numero text primary key,
  prefijo text not null,
  valor integer not null,
  remesa_id text references public.remesas (id),
  pagina integer,
  planilla_uid uuid not null unique,
  dispositivo text,
  estado text not null default 'asignado' check (estado in ('asignado', 'anulado', 'eliminado')),
  origen text not null default 'servidor' check (origen in ('servidor', 'registro_local')),
  asignado timestamptz not null default now(),
  asignado_por uuid,
  actualizado timestamptz
);
create index consecutivos_remesa on public.consecutivos (remesa_id, valor);

alter table public.consecutivos enable row level security;
create policy consecutivos_leer on public.consecutivos
  for select to authenticated
  using ((select private.es_miembro()));

-- ---------------------------------------------------------------------------------------------
-- Asignación atómica de consecutivo
--   * Bloquea la fila de la remesa activa (FOR UPDATE): las llamadas concurrentes se serializan.
--   * Idempotente por planilla_uid: si la respuesta se pierde, reintentar devuelve el mismo número.
--   * Nunca retrocede, nunca reutiliza, bloquea al agotarse la remesa.
-- ---------------------------------------------------------------------------------------------
create or replace function public.asignar_consecutivo(p_planilla uuid, p_dispositivo text default null)
returns table (numero text, pagina integer, remesa_id text, total_paginas integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.remesas%rowtype;
  v integer;
  fin integer;
begin
  if not private.es_miembro() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  if p_planilla is null then
    raise exception 'PLANILLA_SIN_IDENTIFICADOR' using errcode = '22004';
  end if;

  select * into r from public.remesas where activa for update;
  if not found then
    raise exception 'SIN_REMESA_ACTIVA' using errcode = 'P0001';
  end if;

  -- Reintento de la misma planilla: devuelve el número ya asignado.
  return query
    select c.numero, c.pagina, c.remesa_id, rr.total_paginas
    from public.consecutivos c left join public.remesas rr on rr.id = c.remesa_id
    where c.planilla_uid = p_planilla;
  if found then
    return;
  end if;

  v := greatest(coalesce(r.ultimo_numero, r.numero_inicial - 1) + 1, r.numero_inicial);
  while exists (select 1 from public.consecutivos c where c.numero = r.prefijo || v::text) loop
    v := v + 1;
  end loop;
  fin := r.numero_inicial + (r.total_paginas - r.pagina_inicial);
  if v > fin then
    raise exception 'REMESA_AGOTADA: se utilizó % (página % de %)', r.prefijo || fin::text, r.total_paginas, r.total_paginas
      using errcode = 'P0001';
  end if;

  update public.remesas set ultimo_numero = v where id = r.id;
  insert into public.consecutivos (numero, prefijo, valor, remesa_id, pagina, planilla_uid, dispositivo, asignado_por)
  values (r.prefijo || v::text, r.prefijo, v, r.id, r.pagina_inicial + (v - r.numero_inicial), p_planilla, left(p_dispositivo, 80), (select auth.uid()));

  return query select r.prefijo || v::text, r.pagina_inicial + (v - r.numero_inicial), r.id, r.total_paginas;
end;
$$;

-- Registra consecutivos usados antes en modo local (por dispositivo) para que el servidor no los
-- vuelva a asignar. Devuelve conflictos si el mismo número ya pertenece a otra planilla.
create or replace function public.registrar_consecutivos_locales(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  it jsonb;
  pre text;
  val integer;
  num text;
  uid_ uuid;
  rr public.remesas%rowtype;
  existente public.consecutivos%rowtype;
  registrados integer := 0;
  ya integer := 0;
  fuera integer := 0;
  conflictos jsonb := '[]'::jsonb;
begin
  if not private.es_miembro() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 5000 then
    raise exception 'DATOS_INVALIDOS' using errcode = '22023';
  end if;
  perform 1 from public.remesas where activa for update;

  for it in select * from jsonb_array_elements(p_items) loop
    num := upper(btrim(it ->> 'numero'));
    if num !~ '^[A-Z]{1,3}[0-9]{1,9}$' then
      continue;
    end if;
    pre := substring(num from '^[A-Z]+');
    val := substring(num from '[0-9]+$')::integer;
    uid_ := nullif(it ->> 'planilla_uid', '')::uuid;
    select * into rr from public.remesas x
      where x.prefijo = pre and val between x.numero_inicial and x.numero_inicial + (x.total_paginas - x.pagina_inicial);
    if not found then
      fuera := fuera + 1;
      continue;
    end if;
    select * into existente from public.consecutivos c where c.numero = num;
    if found then
      if uid_ is not null and existente.planilla_uid = uid_ then
        ya := ya + 1;
      else
        conflictos := conflictos || jsonb_build_object('numero', num, 'motivo', 'El número ya está registrado para otra planilla');
      end if;
      continue;
    end if;
    insert into public.consecutivos (numero, prefijo, valor, remesa_id, pagina, planilla_uid, dispositivo, estado, origen, asignado_por)
    values (
      num, pre, val, rr.id, rr.pagina_inicial + (val - rr.numero_inicial), coalesce(uid_, gen_random_uuid()),
      left(it ->> 'dispositivo', 80),
      case when it ->> 'estado' in ('anulado', 'eliminado') then it ->> 'estado' else 'asignado' end,
      'registro_local', (select auth.uid())
    );
    update public.remesas set ultimo_numero = greatest(coalesce(ultimo_numero, numero_inicial - 1), val) where id = rr.id;
    registrados := registrados + 1;
  end loop;

  return jsonb_build_object('registrados', registrados, 'existentes', ya, 'fuera_de_remesa', fuera, 'conflictos', conflictos);
end;
$$;

-- Anular o eliminar conserva el consecutivo (solo cambia el estado para trazabilidad).
create or replace function public.marcar_consecutivo(p_numero text, p_estado text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.es_miembro() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  if p_estado not in ('anulado', 'eliminado') then
    raise exception 'ESTADO_INVALIDO' using errcode = '22023';
  end if;
  update public.consecutivos
     set estado = case when estado = 'eliminado' then 'eliminado' else p_estado end, actualizado = now()
   where numero = upper(btrim(p_numero));
end;
$$;

-- Nueva remesa (solo administradores). Cierra la activa y conserva el historial.
create or replace function public.registrar_remesa(p_prefijo text, p_numero_inicial integer, p_pagina_inicial integer, p_total_paginas integer, p_nota text default null)
returns public.remesas
language plpgsql
security definer
set search_path = ''
as $$
declare
  pre text := upper(btrim(p_prefijo));
  fin integer;
  usado integer;
  nueva public.remesas%rowtype;
begin
  if not private.es_admin() then
    raise exception 'NO_AUTORIZADO' using errcode = '42501';
  end if;
  if pre !~ '^[A-Z]{1,3}$' or p_numero_inicial < 1 or p_pagina_inicial < 1 or p_total_paginas < p_pagina_inicial then
    raise exception 'DATOS_INVALIDOS' using errcode = '22023';
  end if;
  perform 1 from public.remesas where activa for update;
  fin := p_numero_inicial + (p_total_paginas - p_pagina_inicial);
  select max(valor) into usado from public.consecutivos where prefijo = pre;
  if usado is not null and p_numero_inicial <= usado then
    raise exception 'NUMERO_YA_UTILIZADO: la serie % ya utilizó hasta %', pre, pre || usado::text using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.remesas x
    where x.prefijo = pre and not (fin < x.numero_inicial or p_numero_inicial > x.numero_inicial + (x.total_paginas - x.pagina_inicial))
  ) then
    raise exception 'RANGO_SUPERPUESTO' using errcode = 'P0001';
  end if;
  update public.remesas set activa = false, cerrada = now() where activa;
  insert into public.remesas (id, prefijo, numero_inicial, pagina_inicial, total_paginas, activa, nota, registrada_por)
  values (pre || p_numero_inicial::text, pre, p_numero_inicial, p_pagina_inicial, p_total_paginas, true, left(p_nota, 200), (select auth.uid()))
  returning * into nueva;
  return nueva;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Privilegios explícitos (las tablas nuevas ya no se exponen automáticamente)
-- ---------------------------------------------------------------------------------------------
revoke all on public.miembros, public.trabajadores, public.remesas, public.consecutivos from anon, public;
grant select on public.miembros, public.remesas, public.consecutivos to authenticated;
grant select, insert, update on public.trabajadores to authenticated;
grant all on public.miembros, public.trabajadores, public.remesas, public.consecutivos to service_role;

revoke all on function public.asignar_consecutivo(uuid, text) from public, anon;
revoke all on function public.registrar_consecutivos_locales(jsonb) from public, anon;
revoke all on function public.marcar_consecutivo(text, text) from public, anon;
revoke all on function public.registrar_remesa(text, integer, integer, integer, text) from public, anon;
grant execute on function public.asignar_consecutivo(uuid, text) to authenticated;
grant execute on function public.registrar_consecutivos_locales(jsonb) to authenticated;
grant execute on function public.marcar_consecutivo(text, text) to authenticated;
grant execute on function public.registrar_remesa(text, integer, integer, integer, text) to authenticated;
revoke all on function private.trabajadores_normalizar() from public, anon, authenticated;
