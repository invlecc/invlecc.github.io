-- =====================================================================
-- Crear el PRIMER administrador (solo se hace una vez).
--
-- Las cuentas siguientes las crea el administrador desde la página, aprobando
-- solicitudes. Pero el primero no tiene quién lo apruebe, así que se hace a mano:
--
--   1. Supabase > Authentication > Users > "Add user" > "Create new user".
--      Escribe tu correo y una contraseña, y marca "Auto Confirm User".
--   2. Cambia abajo el nombre y el correo, y ejecuta esto en el SQL Editor.
-- =====================================================================

insert into public.perfiles (id, nombre, correo, rol)
select id, 'Tu nombre completo', email, 'administrador'
from auth.users
where email = 'tu-correo@ejemplo.com';

-- Debe responder "INSERT 0 1". Si dice "INSERT 0 0", el correo no coincide con el del paso 1.
