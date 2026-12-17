// Edge Function "aprobar-cuenta"
//
// Por qué existe: crear un usuario en Supabase requiere la llave de servicio
// (service_role), que da acceso total. Esa llave NO puede ir en la página, porque
// cualquiera podría leerla. Esta función corre en los servidores de Supabase,
// donde la llave está guardada como secreto, y hace tres cosas:
//   1. Verifica que quien la llama es un administrador activo.
//   2. Envía la invitación por correo a la persona de la solicitud.
//   3. Crea su perfil con el rol elegido y marca la solicitud como aprobada.
//
// Secretos que necesita (Supabase > Edge Functions > Secrets):
//   URL_SITIO  dirección del sitio en GitHub Pages; a ella llega la persona desde el correo.
// SUPABASE_URL y la llave secreta ya los pone Supabase automáticamente
// (SUPABASE_SECRET_KEYS en proyectos nuevos, SUPABASE_SERVICE_ROLE_KEY en los antiguos).

import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ROLES = ['administrador', 'encargado', 'usuario'];

function llaveSecreta(): string {
  try {
    const llaves = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    if (llaves.default) return llaves.default;
  } catch { /* formato inesperado: se usa la llave antigua */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return responder({ error: 'Método no permitido' }, 405);

  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, llaveSecreta(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // 1. ¿Quién llama, y es administrador?
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: { user }, error: errUsuario } = await admin.auth.getUser(token);
    if (errUsuario || !user) return responder({ error: 'Sesión no válida. Vuelve a iniciar sesión.' }, 401);

    const { data: quien } = await admin.from('perfiles').select('rol, activo').eq('id', user.id).maybeSingle();
    if (!quien || !quien.activo || quien.rol !== 'administrador') {
      return responder({ error: 'Solo un administrador puede aprobar cuentas.' }, 403);
    }

    // 2. Datos de la solicitud
    const { solicitud_id, rol } = await req.json();
    if (!ROLES.includes(rol)) return responder({ error: 'Rol no válido.' }, 400);

    const { data: s } = await admin.from('solicitudes_cuenta').select('*').eq('id', solicitud_id).maybeSingle();
    if (!s || s.estado !== 'pendiente') return responder({ error: 'La solicitud no existe o ya fue revisada.' }, 400);

    const { data: existente } = await admin.from('perfiles').select('id').eq('correo', s.correo).maybeSingle();
    if (existente) return responder({ error: 'Ya existe un usuario con ese correo.' }, 400);

    // 3. Invitación por correo: la persona entra al sitio y define su contraseña.
    const { data: inv, error: errInv } = await admin.auth.admin.inviteUserByEmail(s.correo, {
      redirectTo: Deno.env.get('URL_SITIO') ?? undefined,
    });
    if (errInv || !inv?.user) {
      return responder({ error: 'No se pudo enviar la invitación: ' + (errInv?.message ?? 'error desconocido') }, 400);
    }

    // 4. Perfil y cierre de la solicitud
    const { error: errPerfil } = await admin.from('perfiles').insert({
      id: inv.user.id, nombre: s.nombre, correo: s.correo, celular: s.celular,
      entidad: s.entidad, vinculacion: s.vinculacion, grupo: s.grupo, rol,
    });
    if (errPerfil) return responder({ error: 'Se envió la invitación pero falló el perfil: ' + errPerfil.message }, 500);

    await admin.from('solicitudes_cuenta').update({
      estado: 'aprobada', rol_asignado: rol, revisada_por: user.id, revisada_en: new Date().toISOString(),
    }).eq('id', solicitud_id);

    return responder({ ok: true });
  } catch (e) {
    return responder({ error: String(e) }, 500);
  }
});
