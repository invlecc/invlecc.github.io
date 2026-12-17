# LECC · Inventario, préstamo de equipos e ingreso al laboratorio

Sitio web del Laboratorio de Ecosistemas y Cambio Climático (LECC), parte de COLFLUX.

## Qué hace

- **Inventario** de equipos de medición, con buscador y filtros por estado y tipo.
- **Préstamo de equipos**: el usuario lo solicita con los datos de quien lo retira; el encargado aprueba, registra la entrega y luego la devolución (con el estado en que volvió el equipo).
- **Ingreso al laboratorio**: el usuario pide entrar indicando la actividad, el inicio y el fin (de ahí sale cuánto tiempo va a estar); el encargado aprueba y registra la entrada y la salida reales.
- **Cuentas solo por aprobación**: quien no tiene cuenta llena un formulario (correo, celular, entidad, vinculación…). El administrador la aprueba, le asigna un rol y a la persona le llega un correo para crear su contraseña.
- **Código QR por equipo**: al escanear la etiqueta se abre la ficha de ese equipo (si no ha iniciado sesión, primero pide entrar y luego lo lleva a la ficha). Las etiquetas se imprimen desde la sección *Etiquetas QR*.

### Roles

| Rol | Puede |
|---|---|
| Usuario | Ver el inventario, solicitar préstamos e ingresos, cancelar sus solicitudes pendientes |
| Encargado de laboratorio | Todo lo anterior, más aprobar o rechazar, registrar entregas, devoluciones, entradas y salidas |
| Administrador | Todo lo anterior, más aprobar cuentas, cambiar roles, desactivar usuarios y editar el inventario |

## Cómo está construido y por qué

- **GitHub Pages** publica la página (carpeta `web/`). Es gratis y se actualiza sola con cada cambio en `main`.
- **Supabase** guarda los datos (PostgreSQL), maneja el inicio de sesión y aplica los permisos.
  Los permisos están en la base de datos (RLS, seguridad por fila), no en la página: aunque alguien manipule la página desde el navegador, la base no le deja ver ni cambiar lo que no le corresponde.
- **Una Edge Function** (`aprobar-cuenta`) crea los usuarios, porque eso requiere la llave de servicio de Supabase, que nunca puede estar en la página.
- **Sin paso de compilación**: HTML, CSS y JavaScript simples. Se puede editar cualquier archivo y publicar.

```
web/                         lo que se publica
  index.html
  css/estilos.css            colores tomados del logo
  img/                       logo e ícono
  js/config.js               dirección y llave pública de Supabase
  js/datos.js                todas las consultas a la base (y la versión de demostración)
  js/app.js                  pantallas y rutas
  js/vendor/qrcode.js        generador de QR (qrcode-generator 1.4.4, licencia MIT)
supabase/
  01_esquema.sql             tablas, reglas y permisos
  02_primer_administrador.sql
  functions/aprobar-cuenta/  Edge Function
mover-a-github-workflows/     van en .github/workflows/ (ver paso 2.1)
  publicar-sitio.yml         publica web/ en GitHub Pages
  mantener-activo.yml        evita que Supabase pause el proyecto gratuito
```

## Modo demostración

Mientras `web/js/config.js` no tenga los datos de Supabase, la página funciona con datos de ejemplo guardados solo en el navegador, y la pantalla de inicio trae botones para entrar como administrador, encargado o usuario. Sirve para mostrar el prototipo antes de crear la base.

Para verla en el computador: abrir una terminal en la carpeta `web` y ejecutar `python -m http.server 8000`, luego abrir `http://localhost:8000`. (Abrir `index.html` con doble clic no funciona, porque el navegador bloquea los módulos de JavaScript que se cargan desde el disco.)

## Puesta en marcha con datos reales

### 1. Supabase
1. Crear una cuenta en supabase.com y un proyecto nuevo (región: la más cercana, por ejemplo São Paulo o Virginia). Guardar la contraseña de la base.
2. **SQL Editor**: pegar y ejecutar `supabase/01_esquema.sql` completo.
3. **Authentication > Sign In / Providers**: desactivar *Allow new users to sign up*. Así nadie puede registrarse solo; las cuentas salen únicamente de las solicitudes aprobadas.
4. **Authentication > URL Configuration**: en *Site URL* y en *Redirect URLs* poner la dirección de GitHub Pages (paso 2).
5. Crear el primer administrador siguiendo `supabase/02_primer_administrador.sql`.
6. **Edge Functions**: crear la función `aprobar-cuenta` con el contenido de `supabase/functions/aprobar-cuenta/index.ts`, y en *Secrets* agregar `URL_SITIO` con la dirección del sitio.
7. **Correo (recomendado)**: el correo que trae Supabase tiene un límite de envío muy bajo y es solo para pruebas. En *Authentication > Emails > SMTP Settings* conectar una cuenta de correo del laboratorio.
8. **Project Settings > API**: copiar *Project URL* y la llave *anon public* en `web/js/config.js`.

### 2. GitHub
1. Mover los dos archivos de `mover-a-github-workflows/` a una carpeta `.github/workflows/` (GitHub solo lee las tareas automáticas desde ahí) y borrar la carpeta vacía.
2. Crear un repositorio (por ejemplo `lecc`) y subir esta carpeta.
3. **Settings > Pages**: en *Source* elegir *GitHub Actions*. La dirección queda como `https://USUARIO.github.io/lecc/`.
4. **Settings > Secrets and variables > Actions**: crear `SUPABASE_URL` y `SUPABASE_ANON_KEY` (para la tarea que mantiene activo el proyecto).
5. Poner esa dirección en `URL_SITIO` de `web/js/config.js`, para que los QR apunten al sitio publicado.

## Límites del plan gratuito de Supabase

- 500 MB de base de datos: un equipo o una solicitud ocupan del orden de 1 a 2 KB, así que miles de equipos y decenas de miles de préstamos caben de sobra.
- 1 GB de archivos (para fotos, cuando se agreguen): alcanza si las fotos se reducen antes de subirlas.
- El proyecto se pausa tras una semana sin consultas; lo evita `mantener-activo.yml`. Ojo: GitHub desactiva las tareas programadas de un repositorio que pasa 60 días sin cambios, y avisa por correo; basta con reactivarla.
- No incluye copias de seguridad automáticas: conviene exportar la base periódicamente.

## Pendientes conocidos

- Subir fotos de los equipos directamente (hoy se pone un enlace).
- Verificación anti-bots (Cloudflare Turnstile) en el formulario público de solicitud de cuenta.
- Avisos por correo al encargado cuando llega una solicitud, y al usuario cuando se aprueba o rechaza.
- Evitar que se aprueben dos préstamos del mismo equipo con fechas que se cruzan.
- Copia de seguridad periódica de la base.
