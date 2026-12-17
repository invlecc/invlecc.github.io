// Configuración del sitio del LECC.
//
// Mientras SUPABASE_URL y SUPABASE_ANON_KEY estén vacíos, la página funciona en
// MODO DEMOSTRACIÓN: datos de ejemplo guardados solo en el navegador.
//
// Para conectarla a la base real, copia estos dos valores desde
// Supabase > Project Settings > API. La "anon key" es pública por diseño:
// puede ir en el repositorio, porque los permisos los aplica la base de datos (RLS).
// La "service_role key" NUNCA va aquí.

export const CONFIG = {
  SUPABASE_URL: 'https://muvbppycsfvxtyutqbri.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_-IQd1NJ8XArfdtqbRMRiAA_vK4swUHG',

  // Dirección pública del sitio, para los QR. Ejemplo: 'https://tu-usuario.github.io/lecc/'
  // Si se deja vacía, se usa la dirección desde donde se abrió la página.
  URL_SITIO: 'https://invlecc.github.io/',
};
