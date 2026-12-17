-- =====================================================================
-- LECC · Inventario, préstamo de equipos e ingreso al laboratorio
-- Ejecutar COMPLETO, una sola vez, en Supabase > SQL Editor.
--
-- Qué crea:
--   1. Cinco tablas: perfiles, solicitudes_cuenta, equipos, prestamos, ingresos.
--   2. Funciones que dicen el rol de quien está conectado.
--   3. Reglas de negocio (triggers): quién puede cambiar qué estado, y qué pasa
--      con el equipo cuando se entrega o se devuelve.
--   4. Permisos por fila (RLS): qué filas puede ver o cambiar cada rol.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. TABLAS
-- ---------------------------------------------------------------------

-- Una fila por persona con cuenta. El "id" es el mismo de auth.users (la tabla
-- de usuarios de Supabase), así se enlaza la cuenta de acceso con sus datos.
create table public.perfiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  nombre      text not null,
  correo      text not null unique,
  celular     text,
  entidad     text,
  vinculacion text,
  grupo       text,
  rol         text not null default 'usuario'
              check (rol in ('administrador', 'encargado', 'usuario')),
  activo      boolean not null default true,   -- desactivar quita el acceso sin borrar el historial
  creado      timestamptz not null default now()
);

-- Lo que llena una persona sin cuenta en el formulario público.
-- Los límites de longitud evitan que alguien llene la base con texto basura.
create table public.solicitudes_cuenta (
  id           bigint generated always as identity primary key,
  nombre       text not null check (length(nombre) between 3 and 120),
  correo       text not null check (length(correo) <= 160 and correo ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  celular      text not null check (length(celular) between 7 and 20),
  entidad      text not null check (length(entidad) <= 160),
  vinculacion  text not null check (length(vinculacion) <= 60),
  grupo        text check (length(grupo) <= 160),
  motivo       text not null check (length(motivo) <= 1000),
  acepta_datos boolean not null check (acepta_datos),  -- autorización de tratamiento de datos
  estado       text not null default 'pendiente' check (estado in ('pendiente', 'aprobada', 'rechazada')),
  rol_asignado text check (rol_asignado in ('administrador', 'encargado', 'usuario')),
  revisada_por uuid references public.perfiles(id),
  revisada_en  timestamptz,
  creada       timestamptz not null default now()
);
-- No puede haber dos solicitudes pendientes con el mismo correo.
create unique index solicitudes_cuenta_pendiente_unica
  on public.solicitudes_cuenta (lower(correo)) where estado = 'pendiente';

-- El inventario.
create table public.equipos (
  id          bigint generated always as identity primary key,
  codigo      text not null unique,          -- código interno, por ejemplo LECC-014; es lo que va en el QR
  nombre      text not null,
  tipo        text,
  marca       text,
  modelo      text,
  serial      text,
  estado      text not null default 'disponible'
              check (estado in ('disponible', 'prestado', 'mantenimiento', 'danado')),
  ubicacion   text,
  foto_url    text,
  notas       text,
  creado      timestamptz not null default now(),
  actualizado timestamptz not null default now()
);

-- Préstamos de equipos.
create table public.prestamos (
  id                        bigint generated always as identity primary key,
  equipo_id                 bigint not null references public.equipos(id),
  solicitante               uuid not null default auth.uid(),
  proyecto                  text not null,
  destino                   text not null,            -- dónde se va a usar
  fecha_salida              date not null,
  fecha_devolucion_prevista date not null,
  retira_nombre             text not null,            -- quien recoge físicamente el equipo
  retira_documento          text not null,
  retira_celular            text not null,
  observaciones             text,
  estado                    text not null default 'pendiente'
                            check (estado in ('pendiente', 'aprobada', 'rechazada', 'entregada', 'devuelta', 'cancelada')),
  motivo_rechazo            text,
  aprobado_por              uuid,
  aprobado_en               timestamptz,
  entregado_por             uuid references public.perfiles(id),
  entregado_en              timestamptz,
  recibido_por              uuid references public.perfiles(id),
  devuelto_en               timestamptz,
  estado_devolucion         text check (estado_devolucion in ('bueno', 'novedades', 'danado')),
  observaciones_devolucion  text,
  creado                    timestamptz not null default now(),
  -- nombres explícitos: la página los usa para traer los datos de la persona
  constraint prestamos_solicitante_fk  foreign key (solicitante)  references public.perfiles(id),
  constraint prestamos_aprobado_por_fk foreign key (aprobado_por) references public.perfiles(id),
  constraint prestamos_fechas check (fecha_devolucion_prevista >= fecha_salida)
);
create index prestamos_equipo_idx on public.prestamos (equipo_id);
create index prestamos_solicitante_idx on public.prestamos (solicitante);

-- Ingresos al laboratorio: para qué y por cuánto tiempo (inicio y fin).
create table public.ingresos (
  id             bigint generated always as identity primary key,
  solicitante    uuid not null default auth.uid(),
  actividad      text not null,
  inicio         timestamptz not null,
  fin            timestamptz not null,
  acompanantes   text,
  usa_equipos    boolean not null default false,
  observaciones  text,
  estado         text not null default 'pendiente'
                 check (estado in ('pendiente', 'aprobada', 'rechazada', 'realizada', 'cancelada')),
  motivo_rechazo text,
  aprobado_por   uuid references public.perfiles(id),
  aprobado_en    timestamptz,
  entrada_real   timestamptz,   -- lo registra el encargado cuando la persona llega
  salida_real    timestamptz,
  creado         timestamptz not null default now(),
  constraint ingresos_solicitante_fk foreign key (solicitante) references public.perfiles(id),
  constraint ingresos_horario check (fin > inicio)
);
create index ingresos_solicitante_idx on public.ingresos (solicitante);
create index ingresos_inicio_idx on public.ingresos (inicio);


-- ---------------------------------------------------------------------
-- 2. ¿QUIÉN ESTÁ CONECTADO?
-- "security definer" hace que la función lea perfiles con permisos del dueño,
-- para que las reglas RLS puedan consultarla sin quedar en un ciclo.
-- ---------------------------------------------------------------------
create or replace function public.es_activo() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where id = auth.uid() and activo);
$$;

create or replace function public.es_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where id = auth.uid() and activo and rol in ('administrador', 'encargado'));
$$;

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where id = auth.uid() and activo and rol = 'administrador');
$$;

-- Consulta mínima que usa GitHub Actions para que el proyecto gratuito no se pause.
create or replace function public.ping() returns text
language sql stable as $$ select 'ok'::text; $$;


-- ---------------------------------------------------------------------
-- 3. REGLAS DE NEGOCIO
-- ---------------------------------------------------------------------

-- Equipos: marca la fecha de la última modificación.
create or replace function public.equipos_actualizado() returns trigger
language plpgsql as $$
begin
  new.actualizado := now();
  return new;
end $$;
create trigger equipos_actualizado before update on public.equipos
  for each row execute function public.equipos_actualizado();

-- Préstamos.
create or replace function public.prestamos_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  estado_equipo text;
  permitido     boolean;
  fila          prestamos%rowtype;
begin
  if tg_op = 'INSERT' then
    select estado into estado_equipo from equipos where id = new.equipo_id;
    if estado_equipo is null or estado_equipo not in ('disponible', 'prestado') then
      raise exception 'Este equipo no se puede solicitar en este momento.';
    end if;
    -- lo que define el sistema, no quien llena el formulario
    new.solicitante := auth.uid();
    new.estado := 'pendiente';
    new.motivo_rechazo := null;  new.aprobado_por := null;  new.aprobado_en := null;
    new.entregado_por := null;   new.entregado_en := null;
    new.recibido_por := null;    new.devuelto_en := null;
    new.estado_devolucion := null; new.observaciones_devolucion := null;
    new.creado := now();
    return new;
  end if;

  -- Un usuario sin rol de personal solo puede cancelar su propia solicitud pendiente.
  if not es_staff() then
    if old.solicitante <> auth.uid() or old.estado <> 'pendiente' or new.estado <> 'cancelada' then
      raise exception 'Solo puedes cancelar tus solicitudes pendientes.';
    end if;
    fila := old;            -- se descarta cualquier otro cambio que haya enviado
    fila.estado := 'cancelada';
    return fila;
  end if;

  if new.estado is distinct from old.estado then
    permitido := case old.estado
      when 'pendiente' then new.estado in ('aprobada', 'rechazada', 'cancelada')
      when 'aprobada'  then new.estado in ('entregada', 'rechazada', 'cancelada')
      when 'entregada' then new.estado = 'devuelta'
      else false
    end;
    if not permitido then
      raise exception 'No se puede pasar de "%" a "%".', old.estado, new.estado;
    end if;

    if new.estado in ('aprobada', 'rechazada') then
      new.aprobado_por := auth.uid();
      new.aprobado_en := now();
    end if;

    if new.estado = 'entregada' then
      select estado into estado_equipo from equipos where id = new.equipo_id for update;
      if estado_equipo <> 'disponible' then
        raise exception 'El equipo no está disponible: todavía no se ha devuelto o está en mantenimiento.';
      end if;
      new.entregado_por := auth.uid();
      new.entregado_en := now();
      update equipos set estado = 'prestado' where id = new.equipo_id;
    end if;

    if new.estado = 'devuelta' then
      new.recibido_por := auth.uid();
      new.devuelto_en := now();
      update equipos
         set estado = case when new.estado_devolucion = 'danado' then 'danado' else 'disponible' end
       where id = new.equipo_id;
    end if;
  end if;
  return new;
end $$;
create trigger prestamos_reglas before insert or update on public.prestamos
  for each row execute function public.prestamos_reglas();

-- Ingresos.
create or replace function public.ingresos_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  permitido boolean;
  fila      ingresos%rowtype;
begin
  if tg_op = 'INSERT' then
    if new.inicio < now() - interval '1 hour' then
      raise exception 'La hora de inicio ya pasó.';
    end if;
    new.solicitante := auth.uid();
    new.estado := 'pendiente';
    new.motivo_rechazo := null; new.aprobado_por := null; new.aprobado_en := null;
    new.entrada_real := null;   new.salida_real := null;
    new.creado := now();
    return new;
  end if;

  if not es_staff() then
    if old.solicitante <> auth.uid() or old.estado not in ('pendiente', 'aprobada')
       or old.entrada_real is not null or new.estado <> 'cancelada' then
      raise exception 'Solo puedes cancelar tus solicitudes que aún no han empezado.';
    end if;
    fila := old;
    fila.estado := 'cancelada';
    return fila;
  end if;

  if new.estado is distinct from old.estado then
    permitido := case old.estado
      when 'pendiente' then new.estado in ('aprobada', 'rechazada', 'cancelada')
      when 'aprobada'  then new.estado in ('realizada', 'rechazada', 'cancelada')
      else false
    end;
    if not permitido then
      raise exception 'No se puede pasar de "%" a "%".', old.estado, new.estado;
    end if;
    if new.estado in ('aprobada', 'rechazada') then
      new.aprobado_por := auth.uid();
      new.aprobado_en := now();
    end if;
    if new.estado = 'realizada' and new.salida_real is null then
      new.salida_real := now();
    end if;
  end if;
  return new;
end $$;
create trigger ingresos_reglas before insert or update on public.ingresos
  for each row execute function public.ingresos_reglas();


-- ---------------------------------------------------------------------
-- 4. PERMISOS
-- "anon" es quien visita sin iniciar sesión; "authenticated", quien ya entró.
-- Primero se dan permisos generales a nivel de tabla; luego RLS los recorta fila por fila.
-- ---------------------------------------------------------------------
revoke all on public.perfiles, public.solicitudes_cuenta, public.equipos, public.prestamos, public.ingresos from anon;
grant insert on public.solicitudes_cuenta to anon;
grant select, insert, update on public.perfiles, public.solicitudes_cuenta, public.equipos, public.prestamos, public.ingresos to authenticated;
grant delete on public.equipos to authenticated;
grant execute on function public.ping() to anon;
-- service_role es el rol de la Edge Function (llave secreta). Ignora RLS, pero igual necesita permiso sobre las tablas.
grant all on public.perfiles, public.solicitudes_cuenta, public.equipos, public.prestamos, public.ingresos to service_role;
-- Las reglas RLS llaman a estas funciones con el rol de quien consulta: necesita poder ejecutarlas.
grant usage on schema public to anon, authenticated;
grant execute on function public.es_activo(), public.es_staff(), public.es_admin() to authenticated;

alter table public.perfiles           enable row level security;
alter table public.solicitudes_cuenta enable row level security;
alter table public.equipos            enable row level security;
alter table public.prestamos          enable row level security;
alter table public.ingresos           enable row level security;

-- perfiles: cada quien ve el suyo; el personal ve todos; solo el administrador los cambia.
-- (Los perfiles se crean desde la Edge Function, que usa la llave de servicio.)
create policy "ver perfiles" on public.perfiles
  for select to authenticated using (id = auth.uid() or es_staff());
create policy "admin cambia perfiles" on public.perfiles
  for update to authenticated using (es_admin()) with check (es_admin());

-- solicitudes de cuenta: cualquiera puede enviar una; solo el administrador las ve y revisa.
create policy "enviar solicitud de cuenta" on public.solicitudes_cuenta
  for insert to anon, authenticated
  with check (estado = 'pendiente' and revisada_por is null and revisada_en is null and rol_asignado is null);
create policy "admin ve solicitudes de cuenta" on public.solicitudes_cuenta
  for select to authenticated using (es_admin());
create policy "admin revisa solicitudes de cuenta" on public.solicitudes_cuenta
  for update to authenticated using (es_admin()) with check (es_admin());

-- equipos: los usuarios activos ven el inventario; solo el administrador lo modifica.
-- (El cambio a "prestado" o "disponible" lo hace el trigger de préstamos, no la persona.)
create policy "ver equipos" on public.equipos
  for select to authenticated using (es_activo());
create policy "admin crea equipos" on public.equipos
  for insert to authenticated with check (es_admin());
create policy "admin cambia equipos" on public.equipos
  for update to authenticated using (es_admin()) with check (es_admin());
create policy "admin borra equipos" on public.equipos
  for delete to authenticated using (es_admin());

-- préstamos: cada quien ve los suyos; el personal ve y gestiona todos.
create policy "ver prestamos" on public.prestamos
  for select to authenticated using (solicitante = auth.uid() or es_staff());
create policy "crear prestamos" on public.prestamos
  for insert to authenticated with check (es_activo());
create policy "cambiar prestamos" on public.prestamos
  for update to authenticated
  using (es_staff() or (solicitante = auth.uid() and estado = 'pendiente'))
  with check (es_staff() or solicitante = auth.uid());

-- ingresos: igual que los préstamos.
create policy "ver ingresos" on public.ingresos
  for select to authenticated using (solicitante = auth.uid() or es_staff());
create policy "crear ingresos" on public.ingresos
  for insert to authenticated with check (es_activo());
create policy "cambiar ingresos" on public.ingresos
  for update to authenticated
  using (es_staff() or (solicitante = auth.uid() and estado in ('pendiente', 'aprobada')))
  with check (es_staff() or solicitante = auth.uid());
