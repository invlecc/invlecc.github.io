// Interfaz del LECC: rutas, pantallas y acciones.
// Las rutas usan el "#" de la dirección (#/inventario, #/equipo/LECC-001, ...),
// porque GitHub Pages solo sirve archivos y no sabe responder a rutas inventadas.

import { iniciarDatos, MODO_DEMO } from './datos.js';
import { CONFIG } from './config.js';

const $app = document.getElementById('app');
const $nav = document.getElementById('nav');
let D = null;              // capa de datos
let perfil = null;         // usuario con sesión iniciada
let destinoTrasEntrar = null; // a dónde volver después de iniciar sesión (por ejemplo, tras escanear un QR)
let pestanaGestion = 0;

/* ---------- utilidades ---------- */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, raiz = $app) => raiz.querySelector(sel);

const ETQ = {
  equipo: { disponible: 'Disponible', prestado: 'Prestado', mantenimiento: 'En mantenimiento', danado: 'Dañado' },
  solicitud: { pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada', entregada: 'Entregado',
    devuelta: 'Devuelto', realizada: 'Realizado', cancelada: 'Cancelada' },
  rol: { administrador: 'Administrador', encargado: 'Encargado de laboratorio', usuario: 'Usuario' },
  devolucion: { bueno: 'En buen estado', novedades: 'Con novedades', danado: 'Dañado' },
};
const VINCULACIONES = ['Estudiante de pregrado', 'Estudiante de posgrado', 'Docente', 'Investigador', 'Personal administrativo', 'Externo'];

const insignia = (grupo, valor) => `<span class="insignia ins-${esc(valor)}">${esc(ETQ[grupo][valor] || valor)}</span>`;
const esStaff = () => !!perfil && ['administrador', 'encargado'].includes(perfil.rol);
const esAdmin = () => perfil?.rol === 'administrador';

function fFecha(v) {
  if (!v) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { const [y, m, d] = v.split('-'); return `${d}/${m}/${y}`; }
  return new Date(v).toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function hoyISO() { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function duracion(ini, fin) {
  const h = (new Date(fin) - new Date(ini)) / 36e5;
  if (!(h > 0)) return '';
  if (h < 24) return `${Math.round(h * 10) / 10} horas`;
  const d = Math.floor(h / 24), r = Math.round(h - d * 24);
  return `${d} día${d > 1 ? 's' : ''}${r ? ` y ${r} h` : ''}`;
}
function ir(ruta) { if (location.hash === '#' + ruta) enrutar(); else location.hash = ruta; }
function aviso(msg, tipo = 'ok') {
  const el = document.getElementById('aviso');
  el.textContent = msg; el.className = 'visible ' + tipo;
  clearTimeout(aviso.t); aviso.t = setTimeout(() => { el.className = ''; }, 4000);
}
const vacio = (texto) => `<p class="vacio">${esc(texto)}</p>`;

function campo(o) {
  const id = 'c-' + o.nombre;
  const req = o.req ? 'required' : '';
  let control;
  if (o.tipo === 'select') {
    control = `<select id="${id}" name="${o.nombre}" ${req} ${o.attrs || ''}>${o.vacio ? `<option value="">${esc(o.vacio)}</option>` : ''}${
      o.opciones.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(o.valor ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  } else if (o.tipo === 'textarea') {
    control = `<textarea id="${id}" name="${o.nombre}" rows="3" ${req} ${o.attrs || ''}>${esc(o.valor)}</textarea>`;
  } else {
    control = `<input id="${id}" name="${o.nombre}" type="${o.tipo || 'text'}" value="${esc(o.valor)}" ${req} ${o.attrs || ''}>`;
  }
  return `<div class="campo"><label for="${id}">${esc(o.etiqueta)}${o.req ? ' <span class="req">*</span>' : ''}</label>${control}${o.ayuda ? `<small>${esc(o.ayuda)}</small>` : ''}</div>`;
}

// Conecta un formulario: evita el envío normal, bloquea el botón y muestra los errores.
function alEnviar(form, fn) {
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    const err = form.querySelector('.error');
    if (err) err.textContent = '';
    if (btn) btn.disabled = true;
    try { await fn(Object.fromEntries(new FormData(form)), form); }
    catch (e) { if (err) err.textContent = e.message; else aviso(e.message, 'mal'); }
    finally { if (btn) btn.disabled = false; }
  });
}

// Primer toque cambia el texto del botón; el segundo confirma.
function confirmar(btn) {
  if (btn.dataset.seguro) return true;
  btn.dataset.seguro = '1'; btn.textContent = '¿Seguro? Toca de nuevo';
  return false;
}

function urlEquipo(codigo) {
  const base = (CONFIG.URL_SITIO || location.origin + location.pathname).replace(/#.*$/, '');
  return base + '#/equipo/' + encodeURIComponent(codigo);
}
function qrImg(texto, celda = 4) {
  if (typeof window.qrcode !== 'function') return '<p class="nota">No se pudo cargar el generador de códigos QR.</p>';
  const qr = window.qrcode(0, 'M');
  qr.addData(texto); qr.make();
  return `<img class="qr" alt="Código QR" src="${qr.createDataURL(celda, 2)}">`;
}

/* ---------- rutas ---------- */
// [expresión, pantalla, nivel]  nivel: publica | sesion | staff | admin
const RUTAS = [
  [/^\/entrar$/, vEntrar, 'publica'],
  [/^\/solicitar-cuenta$/, vSolicitarCuenta, 'publica'],
  [/^\/recuperar$/, vRecuperar, 'publica'],
  [/^\/clave$/, vClave, 'sesion'],
  [/^\/inventario$/, vInventario, 'sesion'],
  [/^\/equipo\/([^/]+)$/, vEquipo, 'sesion'],
  [/^\/prestamo\/([^/]+)$/, vNuevoPrestamo, 'sesion'],
  [/^\/ingreso$/, vNuevoIngreso, 'sesion'],
  [/^\/mis-solicitudes$/, vMisSolicitudes, 'sesion'],
  [/^\/gestion$/, vGestion, 'staff'],
  [/^\/etiquetas$/, vEtiquetas, 'staff'],
  [/^\/admin\/cuentas$/, vCuentas, 'admin'],
  [/^\/admin\/usuarios$/, vUsuarios, 'admin'],
  [/^\/admin\/equipo\/(nuevo|\d+)$/, vEditarEquipo, 'admin'],
];

async function enrutar() {
  const ruta = location.hash.slice(1) || '/inventario';
  const def = RUTAS.find(([re]) => re.test(ruta));
  if (!def) return ir('/inventario');
  const [re, vista, nivel] = def;
  const params = ruta.match(re).slice(1).map(decodeURIComponent);

  const sesion = await D.sesion();
  perfil = null;
  if (sesion) { try { perfil = await D.perfil(); } catch { perfil = null; } }

  if (nivel !== 'publica') {
    if (!sesion) { destinoTrasEntrar = ruta; return ir('/entrar'); }
    pintarNav(ruta);
    if (!perfil || !perfil.activo) return vMensaje('Cuenta no activa', 'Tu cuenta no está activa. Comunícate con el administrador del laboratorio.');
    if (nivel === 'staff' && !esStaff()) return vMensaje('Sin permiso', 'Esta sección es solo para el personal del laboratorio.');
    if (nivel === 'admin' && !esAdmin()) return vMensaje('Sin permiso', 'Esta sección es solo para el administrador.');
  } else if (perfil && ruta === '/entrar') {
    return ir('/inventario');
  }
  pintarNav(ruta);
  $app.onclick = null; $app.onchange = null; // quita los manejadores de la pantalla anterior
  $app.innerHTML = '<p class="cargando">Cargando…</p>';
  try { await vista(...params); }
  catch (e) { vMensaje('Algo salió mal', e.message); }
  window.scrollTo(0, 0);
}

function pintarNav(ruta = '') {
  if (!perfil) { $nav.innerHTML = ''; return; }
  const items = [['/inventario', 'Inventario'], ['/ingreso', 'Ingreso al laboratorio'], ['/mis-solicitudes', 'Mis solicitudes']];
  if (esStaff()) items.push(['/gestion', 'Gestión']);
  if (esAdmin()) items.push(['/admin/cuentas', 'Cuentas'], ['/admin/usuarios', 'Usuarios']);
  $nav.innerHTML = items.map(([r, t]) => `<a href="#${r}" class="${ruta.startsWith(r) ? 'activo' : ''}">${t}</a>`).join('') +
    `<span class="quien" title="${esc(perfil.correo)}">${esc(perfil.nombre.split(' ')[0])} · ${esc(ETQ.rol[perfil.rol])}</span>` +
    '<button class="enlace" id="btn-salir" type="button">Salir</button>';
  document.getElementById('btn-salir').onclick = async () => { await D.salir(); perfil = null; ir('/entrar'); };
}

function vMensaje(titulo, texto) {
  $app.innerHTML = `<section class="tarjeta angosta"><h1>${esc(titulo)}</h1><p>${esc(texto)}</p><a class="btn sec" href="#/inventario">Ir al inventario</a></section>`;
}

/* ---------- acceso ---------- */
async function vEntrar() {
  const vieneDeQR = destinoTrasEntrar?.startsWith('/equipo/');
  $app.innerHTML = `<section class="tarjeta angosta">
    <h1>Iniciar sesión</h1>
    <p class="sub">Inventario, préstamo de equipos e ingreso al laboratorio.</p>
    ${vieneDeQR ? '<p class="nota">Inicia sesión para ver el equipo que escaneaste.</p>' : ''}
    <form id="f">
      ${campo({ etiqueta: 'Correo', nombre: 'correo', tipo: 'email', req: true, attrs: 'autocomplete="username"' })}
      ${campo({ etiqueta: 'Contraseña', nombre: 'clave', tipo: 'password', req: !MODO_DEMO, attrs: 'autocomplete="current-password"' })}
      <p class="error"></p>
      <button type="submit" class="btn ancho">Entrar</button>
    </form>
    <p class="enlaces"><a href="#/recuperar">Olvidé mi contraseña</a><a href="#/solicitar-cuenta">¿No tienes cuenta? Solicítala</a></p>
    ${MODO_DEMO ? `<div class="demo-roles"><p>Demostración: entra con un rol de prueba.</p>
      ${[['admin@lecc.demo', 'Administrador'], ['encargado@lecc.demo', 'Encargado'], ['usuario@lecc.demo', 'Usuario']]
        .map(([c, t]) => `<button class="btn sec" type="button" data-correo="${c}">${t}</button>`).join('')}</div>` : ''}
  </section>`;
  const entrar = async (correo, clave) => {
    await D.entrar(correo, clave);
    const d = destinoTrasEntrar || '/inventario';
    destinoTrasEntrar = null;
    ir(d);
  };
  alEnviar($('#f'), (v) => entrar(v.correo, v.clave));
  $app.querySelectorAll('[data-correo]').forEach((b) => { b.onclick = () => entrar(b.dataset.correo, 'demo').catch((e) => aviso(e.message, 'mal')); });
}

async function vSolicitarCuenta() {
  $app.innerHTML = `<section class="tarjeta angosta">
    <h1>Solicitar una cuenta</h1>
    <p class="sub">El administrador del laboratorio revisa cada solicitud. Si la aprueba, te llega un correo para crear tu contraseña.</p>
    <form id="f">
      ${campo({ etiqueta: 'Nombre completo', nombre: 'nombre', req: true, attrs: 'maxlength="120"' })}
      ${campo({ etiqueta: 'Correo electrónico', nombre: 'correo', tipo: 'email', req: true, ayuda: 'Preferiblemente el institucional.' })}
      ${campo({ etiqueta: 'Celular', nombre: 'celular', tipo: 'tel', req: true, attrs: 'pattern="[0-9+ ]{7,20}"' })}
      ${campo({ etiqueta: 'Entidad', nombre: 'entidad', req: true, ayuda: 'Universidad, empresa o institución a la que perteneces.' })}
      ${campo({ etiqueta: 'Tipo de vinculación', nombre: 'vinculacion', tipo: 'select', req: true, vacio: 'Selecciona…', opciones: VINCULACIONES.map((v) => [v, v]) })}
      ${campo({ etiqueta: 'Grupo o proyecto', nombre: 'grupo', ayuda: 'Por ejemplo, COLFLUX.' })}
      ${campo({ etiqueta: '¿Para qué necesitas la cuenta?', nombre: 'motivo', tipo: 'textarea', req: true, attrs: 'maxlength="1000"' })}
      <label class="check"><input type="checkbox" name="acepta" required>
        Autorizo el tratamiento de mis datos personales para gestionar préstamos e ingresos del laboratorio (Ley 1581 de 2012).</label>
      <p class="error"></p>
      <button type="submit" class="btn ancho">Enviar solicitud</button>
    </form>
    <p class="enlaces"><a href="#/entrar">Ya tengo cuenta</a></p>
  </section>`;
  alEnviar($('#f'), async (v) => {
    delete v.acepta;
    const correo = v.correo.trim().toLowerCase();
    await D.solicitarCuenta({ ...v, correo, acepta_datos: true });
    $app.innerHTML = `<section class="tarjeta angosta"><h1>Solicitud enviada</h1>
      <p>Cuando el administrador la revise, te llegará un correo a <b>${esc(correo)}</b> para crear tu contraseña.</p>
      <a class="btn" href="#/${perfil ? 'admin/cuentas' : 'entrar'}">Volver</a></section>`;
  });
}

async function vRecuperar() {
  $app.innerHTML = `<section class="tarjeta angosta"><h1>Recuperar contraseña</h1>
    <p class="sub">Te enviaremos un enlace para crear una contraseña nueva.</p>
    <form id="f">${campo({ etiqueta: 'Correo', nombre: 'correo', tipo: 'email', req: true })}
      <p class="error"></p><button type="submit" class="btn ancho">Enviar enlace</button></form>
    <p class="enlaces"><a href="#/entrar">Volver</a></p></section>`;
  alEnviar($('#f'), async (v) => {
    await D.recuperarClave(v.correo);
    vMensaje('Revisa tu correo', 'Si el correo está registrado, te llegará un enlace para crear una contraseña nueva.');
  });
}

async function vClave() {
  $app.innerHTML = `<section class="tarjeta angosta"><h1>Crea tu contraseña</h1>
    <form id="f">
      ${campo({ etiqueta: 'Contraseña nueva', nombre: 'clave', tipo: 'password', req: true, attrs: 'minlength="8" autocomplete="new-password"', ayuda: 'Mínimo 8 caracteres.' })}
      ${campo({ etiqueta: 'Repítela', nombre: 'clave2', tipo: 'password', req: true, attrs: 'minlength="8" autocomplete="new-password"' })}
      <p class="error"></p><button type="submit" class="btn ancho">Guardar</button></form></section>`;
  alEnviar($('#f'), async (v) => {
    if (v.clave !== v.clave2) throw new Error('Las contraseñas no coinciden.');
    await D.cambiarClave(v.clave);
    aviso('Contraseña guardada.'); ir('/inventario');
  });
}

/* ---------- inventario ---------- */
async function vInventario() {
  const equipos = await D.equipos();
  const tipos = [...new Set(equipos.map((e) => e.tipo).filter(Boolean))].sort();
  $app.innerHTML = `<div class="titulo-fila"><h1>Inventario de equipos</h1>
      ${esStaff() ? `<div class="acciones"><a class="btn sec" href="#/etiquetas">Etiquetas QR</a>${esAdmin() ? '<a class="btn" href="#/admin/equipo/nuevo">Nuevo equipo</a>' : ''}</div>` : ''}</div>
    <div class="filtros">
      <input id="buscar" type="search" placeholder="Buscar por nombre, código, marca o serial" aria-label="Buscar">
      <select id="f-estado" aria-label="Estado"><option value="">Todos los estados</option>${Object.entries(ETQ.equipo).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
      <select id="f-tipo" aria-label="Tipo"><option value="">Todos los tipos</option>${tipos.map((t) => `<option>${esc(t)}</option>`).join('')}</select>
    </div>
    <p class="conteo" id="conteo"></p>
    <div class="rejilla" id="lista"></div>`;
  const pintar = () => {
    const q = $('#buscar').value.trim().toLowerCase();
    const es = $('#f-estado').value, ti = $('#f-tipo').value;
    const f = equipos.filter((e) => (!es || e.estado === es) && (!ti || e.tipo === ti) &&
      (!q || [e.codigo, e.nombre, e.marca, e.modelo, e.serial, e.tipo].join(' ').toLowerCase().includes(q)));
    $('#conteo').textContent = `${f.length} de ${equipos.length} equipos`;
    $('#lista').innerHTML = f.length ? f.map((e) => `<a class="tarjeta equipo" href="#/equipo/${encodeURIComponent(e.codigo)}">
        <div class="eq-cab"><span class="codigo">${esc(e.codigo)}</span>${insignia('equipo', e.estado)}</div>
        <h3>${esc(e.nombre)}</h3>
        <p>${esc([e.marca, e.modelo].filter(Boolean).join(' '))}</p>
        <p class="tenue">${esc([e.tipo, e.ubicacion].filter(Boolean).join(' · '))}</p></a>`).join('')
      : vacio(equipos.length ? 'Ningún equipo coincide con la búsqueda.' : 'Todavía no hay equipos registrados.');
  };
  ['#buscar', '#f-estado', '#f-tipo'].forEach((s) => $(s).addEventListener('input', pintar));
  pintar();
}

async function vEquipo(codigo) {
  const e = await D.equipo(codigo);
  if (!e) return vMensaje('Equipo no encontrado', `No hay ningún equipo con el código ${codigo}.`);
  const solicitable = ['disponible', 'prestado'].includes(e.estado);
  const hist = esStaff() ? await D.prestamos({ equipo_id: e.id }) : [];
  const datos = [['Tipo', e.tipo], ['Marca', e.marca], ['Modelo', e.modelo], ['Serial', e.serial], ['Ubicación', e.ubicacion], ['Notas', e.notas]]
    .filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
  $app.innerHTML = `<p class="miga"><a href="#/inventario">← Inventario</a></p>
    <section class="tarjeta">
      <div class="ficha-cab"><div><span class="codigo">${esc(e.codigo)}</span><h1>${esc(e.nombre)}</h1></div>${insignia('equipo', e.estado)}</div>
      ${e.foto_url ? `<img class="foto" src="${esc(e.foto_url)}" alt="Foto de ${esc(e.nombre)}">` : ''}
      <dl class="datos">${datos}</dl>
      ${e.estado === 'prestado' ? '<p class="nota">Está prestado. Puedes solicitarlo para una fecha posterior a su devolución.</p>' : ''}
      <div class="acciones">
        ${solicitable ? `<a class="btn" href="#/prestamo/${encodeURIComponent(e.codigo)}">Solicitar préstamo</a>`
          : `<p class="nota">Este equipo no se puede solicitar ahora (${esc(ETQ.equipo[e.estado])}).</p>`}
        ${esAdmin() ? `<a class="btn sec" href="#/admin/equipo/${e.id}">Editar</a>` : ''}
      </div>
    </section>
    ${esStaff() ? `<section class="tarjeta"><h2>Código QR</h2>
        <div class="qr-fila">${qrImg(urlEquipo(e.codigo), 5)}
        <p class="tenue">Al escanearlo se abre esta ficha. Para imprimir las etiquetas de todos los equipos, usa <a href="#/etiquetas">Etiquetas QR</a>.</p></div></section>
      <section class="tarjeta"><h2>Historial de préstamos</h2>
        ${hist.length ? hist.map((p) => itemPrestamo(p, 'historial')).join('') : vacio('Este equipo no tiene préstamos registrados.')}</section>` : ''}`;
}

/* ---------- solicitudes ---------- */
async function vNuevoPrestamo(codigo) {
  const e = await D.equipo(codigo);
  if (!e) return vMensaje('Equipo no encontrado', `No hay ningún equipo con el código ${codigo}.`);
  const hoy = hoyISO();
  $app.innerHTML = `<p class="miga"><a href="#/equipo/${encodeURIComponent(codigo)}">← ${esc(e.nombre)}</a></p>
    <section class="tarjeta angosta"><h1>Solicitar préstamo</h1>
    <p class="sub"><span class="codigo">${esc(e.codigo)}</span> ${esc(e.nombre)}</p>
    <form id="f">
      <fieldset><legend>Uso del equipo</legend>
        ${campo({ etiqueta: 'Proyecto o actividad', nombre: 'proyecto', req: true })}
        ${campo({ etiqueta: 'Lugar de uso', nombre: 'destino', req: true, ayuda: 'Sitio de campo o laboratorio donde se usará.' })}
        <div class="dos">
          ${campo({ etiqueta: 'Fecha de salida', nombre: 'fecha_salida', tipo: 'date', req: true, valor: hoy, attrs: `min="${hoy}"` })}
          ${campo({ etiqueta: 'Fecha de devolución', nombre: 'fecha_devolucion_prevista', tipo: 'date', req: true, attrs: `min="${hoy}"` })}
        </div>
      </fieldset>
      <fieldset><legend>Persona que retira el equipo</legend>
        ${campo({ etiqueta: 'Nombre completo', nombre: 'retira_nombre', req: true, valor: perfil.nombre })}
        <div class="dos">
          ${campo({ etiqueta: 'Documento de identidad', nombre: 'retira_documento', req: true })}
          ${campo({ etiqueta: 'Celular', nombre: 'retira_celular', tipo: 'tel', req: true, valor: perfil.celular })}
        </div>
        <small>Si lo recoge otra persona, cambia estos datos por los de ella.</small>
      </fieldset>
      ${campo({ etiqueta: 'Observaciones', nombre: 'observaciones', tipo: 'textarea' })}
      <p class="error"></p><button type="submit" class="btn ancho">Enviar solicitud</button>
    </form></section>`;
  alEnviar($('#f'), async (v) => {
    if (v.fecha_devolucion_prevista < v.fecha_salida) throw new Error('La fecha de devolución no puede ser anterior a la de salida.');
    await D.crearPrestamo({ ...v, equipo_id: e.id });
    aviso('Solicitud enviada. El encargado del laboratorio la revisará.');
    ir('/mis-solicitudes');
  });
}

async function vNuevoIngreso() {
  $app.innerHTML = `<section class="tarjeta angosta"><h1>Solicitar ingreso al laboratorio</h1>
    <p class="sub">Indica qué vas a hacer y cuánto tiempo vas a estar. El encargado aprueba la solicitud.</p>
    <form id="f">
      ${campo({ etiqueta: 'Actividad que vas a realizar', nombre: 'actividad', tipo: 'textarea', req: true })}
      <div class="dos">
        ${campo({ etiqueta: 'Inicio', nombre: 'inicio', tipo: 'datetime-local', req: true })}
        ${campo({ etiqueta: 'Fin', nombre: 'fin', tipo: 'datetime-local', req: true })}
      </div>
      <p class="duracion" id="duracion"></p>
      ${campo({ etiqueta: 'Acompañantes', nombre: 'acompanantes', tipo: 'textarea', ayuda: 'Nombres de quienes entran contigo, si los hay.' })}
      <label class="check"><input type="checkbox" name="usa_equipos"> Voy a usar equipos del laboratorio</label>
      ${campo({ etiqueta: 'Observaciones', nombre: 'observaciones', tipo: 'textarea' })}
      <p class="error"></p><button type="submit" class="btn ancho">Enviar solicitud</button>
    </form></section>`;
  const mostrarDuracion = () => {
    const i = $('#c-inicio').value, f = $('#c-fin').value;
    const d = i && f ? duracion(i, f) : '';
    $('#duracion').textContent = d ? `Tiempo en el laboratorio: ${d}` : (i && f ? 'El fin debe ser posterior al inicio.' : '');
  };
  ['#c-inicio', '#c-fin'].forEach((s) => $(s).addEventListener('input', mostrarDuracion));
  alEnviar($('#f'), async (v) => {
    const inicio = new Date(v.inicio), fin = new Date(v.fin);
    if (!(fin > inicio)) throw new Error('La hora de fin debe ser posterior a la de inicio.');
    await D.crearIngreso({ actividad: v.actividad, inicio: inicio.toISOString(), fin: fin.toISOString(),
      acompanantes: v.acompanantes, usa_equipos: v.usa_equipos === 'on', observaciones: v.observaciones });
    aviso('Solicitud enviada. El encargado del laboratorio la revisará.');
    ir('/mis-solicitudes');
  });
}

async function vMisSolicitudes() {
  const [ps, is] = await Promise.all([D.prestamos({ mios: true }), D.ingresos({ mios: true })]);
  $app.innerHTML = `<h1>Mis solicitudes</h1>
    <section class="tarjeta"><div class="titulo-fila"><h2>Préstamos de equipos</h2><a class="btn sec peq" href="#/inventario">Solicitar un equipo</a></div>
      ${ps.length ? ps.map((p) => itemPrestamo(p, 'mio')).join('') : vacio('No has solicitado préstamos.')}</section>
    <section class="tarjeta"><div class="titulo-fila"><h2>Ingresos al laboratorio</h2><a class="btn sec peq" href="#/ingreso">Solicitar ingreso</a></div>
      ${is.length ? is.map((i) => itemIngreso(i, 'mio')).join('') : vacio('No has solicitado ingresos.')}</section>`;
  conectarAcciones(vMisSolicitudes);
}

/* ---------- tarjetas de préstamo e ingreso ---------- */
function itemPrestamo(p, modo) {
  const vencido = p.estado === 'entregada' && p.fecha_devolucion_prevista < hoyISO();
  return `<article class="item ${vencido ? 'vencido' : ''}" data-id="${p.id}" data-tipo="p">
    <div class="item-cab"><div><span class="codigo">${esc(p.equipo?.codigo)}</span> <b>${esc(p.equipo?.nombre)}</b></div>
      <div>${insignia('solicitud', p.estado)}${vencido ? '<span class="insignia ins-vencido">Vencido</span>' : ''}</div></div>
    <p>${esc(fFecha(p.fecha_salida))} → ${esc(fFecha(p.fecha_devolucion_prevista))} · ${esc(p.destino)}</p>
    ${modo !== 'mio' ? `<p class="tenue">Solicita: ${esc(p.persona?.nombre)}${p.persona?.entidad ? ` (${esc(p.persona.entidad)})` : ''} · ${esc(p.persona?.correo || '')}</p>
      <p class="tenue">Retira: ${esc(p.retira_nombre)} · doc. ${esc(p.retira_documento)} · cel. ${esc(p.retira_celular)}</p>` : ''}
    <p class="tenue">Proyecto: ${esc(p.proyecto)}${p.observaciones ? ` · ${esc(p.observaciones)}` : ''}</p>
    ${p.motivo_rechazo ? `<p class="nota mal">Motivo: ${esc(p.motivo_rechazo)}</p>` : ''}
    ${p.entregado_en ? `<p class="tenue">Entregado el ${esc(fFecha(p.entregado_en))}${p.devuelto_en ? ` · Devuelto el ${esc(fFecha(p.devuelto_en))} (${esc(ETQ.devolucion[p.estado_devolucion] || '')})` : ''}</p>` : ''}
    ${p.observaciones_devolucion ? `<p class="tenue">Al devolver: ${esc(p.observaciones_devolucion)}</p>` : ''}
    <div class="acciones">${accionesPrestamo(p, modo)}</div></article>`;
}
function accionesPrestamo(p, modo) {
  if (modo === 'historial') return '';
  if (modo === 'mio') return p.estado === 'pendiente' ? '<button class="btn peq sec" type="button" data-acc="cancelar">Cancelar solicitud</button>' : '';
  return {
    pendiente: '<button class="btn peq" type="button" data-acc="aprobar">Aprobar</button><button class="btn peq peligro" type="button" data-acc="rechazar">Rechazar</button>',
    aprobada: '<button class="btn peq" type="button" data-acc="entregar">Registrar entrega</button><button class="btn peq sec" type="button" data-acc="rechazar">Anular</button>',
    entregada: '<button class="btn peq" type="button" data-acc="devolver">Registrar devolución</button>',
  }[p.estado] || '';
}

function itemIngreso(i, modo) {
  return `<article class="item" data-id="${i.id}" data-tipo="i">
    <div class="item-cab"><div><b>${esc(fFecha(i.inicio))}</b> → ${esc(fFecha(i.fin))} <span class="tenue">(${esc(duracion(i.inicio, i.fin))})</span></div>
      <div>${insignia('solicitud', i.estado)}</div></div>
    ${modo !== 'mio' ? `<p class="tenue">${esc(i.persona?.nombre)}${i.persona?.entidad ? ` · ${esc(i.persona.entidad)}` : ''}${i.persona?.celular ? ` · cel. ${esc(i.persona.celular)}` : ''}</p>` : ''}
    <p>${esc(i.actividad)}</p>
    ${i.acompanantes ? `<p class="tenue">Acompañantes: ${esc(i.acompanantes)}</p>` : ''}
    ${i.usa_equipos ? '<p class="tenue">Usará equipos del laboratorio</p>' : ''}
    ${i.observaciones ? `<p class="tenue">${esc(i.observaciones)}</p>` : ''}
    ${i.entrada_real ? `<p class="tenue">Entrada registrada: ${esc(fFecha(i.entrada_real))}${i.salida_real ? ` · Salida: ${esc(fFecha(i.salida_real))}` : ''}</p>` : ''}
    ${i.motivo_rechazo ? `<p class="nota mal">Motivo: ${esc(i.motivo_rechazo)}</p>` : ''}
    <div class="acciones">${accionesIngreso(i, modo)}</div></article>`;
}
function accionesIngreso(i, modo) {
  if (modo === 'mio') {
    return ['pendiente', 'aprobada'].includes(i.estado) && !i.entrada_real
      ? '<button class="btn peq sec" type="button" data-acc="cancelar">Cancelar solicitud</button>' : '';
  }
  if (i.estado === 'pendiente') return '<button class="btn peq" type="button" data-acc="aprobar">Aprobar</button><button class="btn peq peligro" type="button" data-acc="rechazar">Rechazar</button>';
  if (i.estado === 'aprobada' && !i.entrada_real) return '<button class="btn peq" type="button" data-acc="entrada">Registrar entrada</button><button class="btn peq sec" type="button" data-acc="rechazar">Anular</button>';
  if (i.estado === 'aprobada') return '<button class="btn peq" type="button" data-acc="salida">Registrar salida</button>';
  return '';
}

// Un solo manejador para todos los botones de las tarjetas.
function conectarAcciones(recargar) {
  $app.onclick = async (ev) => {
    const b = ev.target.closest('[data-acc]');
    if (!b) return;
    const item = b.closest('[data-id]');
    const id = Number(item.dataset.id);
    const act = item.dataset.tipo === 'p' ? (c) => D.actualizarPrestamo(id, c) : (c) => D.actualizarIngreso(id, c);
    const hacer = async (cambios, msg) => {
      b.disabled = true;
      try { await act(cambios); aviso(msg); await recargar(); }
      catch (e) { aviso(e.message, 'mal'); b.disabled = false; }
    };
    switch (b.dataset.acc) {
      case 'aprobar': return hacer({ estado: 'aprobada' }, 'Solicitud aprobada.');
      case 'entregar': return hacer({ estado: 'entregada' }, 'Entrega registrada.');
      case 'entrada': return hacer({ entrada_real: new Date().toISOString() }, 'Entrada registrada.');
      case 'salida': return hacer({ estado: 'realizada', salida_real: new Date().toISOString() }, 'Salida registrada.');
      case 'cancelar': if (confirmar(b)) return hacer({ estado: 'cancelada' }, 'Solicitud cancelada.'); return;
      case 'rechazar':
        return formEnLinea(item, campo({ etiqueta: 'Motivo (lo verá el solicitante)', nombre: 'motivo_rechazo', req: true }),
          'Confirmar', (v) => act({ estado: 'rechazada', motivo_rechazo: v.motivo_rechazo }), 'Solicitud rechazada.', recargar);
      case 'devolver':
        return formEnLinea(item,
          campo({ etiqueta: 'Estado del equipo al recibirlo', nombre: 'estado_devolucion', tipo: 'select', req: true, valor: 'bueno', opciones: Object.entries(ETQ.devolucion) }) +
          campo({ etiqueta: 'Observaciones', nombre: 'observaciones_devolucion', tipo: 'textarea' }),
          'Confirmar devolución', (v) => act({ estado: 'devuelta', ...v }), 'Devolución registrada.', recargar);
      default: return undefined;
    }
  };
}

function formEnLinea(item, html, texto, fn, msg, recargar) {
  document.querySelectorAll('form.inline').forEach((f) => f.remove());
  const f = document.createElement('form');
  f.className = 'inline';
  f.innerHTML = `${html}<p class="error"></p><div class="acciones"><button type="submit" class="btn peq">${esc(texto)}</button>
    <button type="button" class="btn peq sec" data-cerrar>Volver</button></div>`;
  item.append(f);
  f.querySelector('[data-cerrar]').onclick = () => f.remove();
  alEnviar(f, async (v) => { await fn(v); aviso(msg); await recargar(); });
}

/* ---------- gestión (encargado y administrador) ---------- */
async function vGestion() {
  const [ps, is] = await Promise.all([D.prestamos(), D.ingresos()]);
  const porFecha = (c) => (a, b) => String(a[c]).localeCompare(String(b[c]));
  const cerrados = (r) => ['rechazada', 'devuelta', 'realizada', 'cancelada'].includes(r.estado);
  const grupos = [
    ['Préstamos por aprobar', ps.filter((p) => p.estado === 'pendiente').sort(porFecha('fecha_salida')), 'p'],
    ['Por entregar', ps.filter((p) => p.estado === 'aprobada').sort(porFecha('fecha_salida')), 'p'],
    ['Prestados', ps.filter((p) => p.estado === 'entregada').sort(porFecha('fecha_devolucion_prevista')), 'p'],
    ['Ingresos por aprobar', is.filter((i) => i.estado === 'pendiente').sort(porFecha('inicio')), 'i'],
    ['Ingresos aprobados', is.filter((i) => i.estado === 'aprobada').sort(porFecha('inicio')), 'i'],
    ['Historial', [...ps.filter(cerrados).map((p) => ({ ...p, _t: 'p' })), ...is.filter(cerrados).map((i) => ({ ...i, _t: 'i' }))]
      .sort((a, b) => String(b.creado).localeCompare(String(a.creado))).slice(0, 60), 'mixto'],
  ];
  const [, lista, tipo] = grupos[pestanaGestion];
  const render = (r) => ((tipo === 'p' || r._t === 'p') ? itemPrestamo(r, 'gestion') : itemIngreso(r, 'gestion'));
  $app.innerHTML = `<h1>Gestión del laboratorio</h1>
    <div class="pestanas" role="tablist">${grupos.map(([t, l], n) => `<button type="button" role="tab" class="${n === pestanaGestion ? 'activa' : ''}" data-pestana="${n}">
      ${esc(t)}${n < 5 ? ` <span class="cuenta ${l.length ? 'hay' : ''}">${l.length}</span>` : ''}</button>`).join('')}</div>
    <section class="tarjeta">${lista.length ? lista.map(render).join('') : vacio('No hay nada pendiente aquí.')}</section>`;
  $app.querySelectorAll('[data-pestana]').forEach((b) => { b.onclick = () => { pestanaGestion = Number(b.dataset.pestana); vGestion(); }; });
  conectarAcciones(vGestion);
}

async function vEtiquetas() {
  const equipos = await D.equipos();
  $app.innerHTML = `<div class="titulo-fila no-imprimir"><h1>Etiquetas QR</h1><button class="btn" type="button" id="imprimir">Imprimir</button></div>
    <p class="tenue no-imprimir">Recorta cada etiqueta y pégala en su equipo. Al escanearla se abre la ficha del equipo.</p>
    <div class="etiquetas">${equipos.map((e) => `<div class="etiqueta">${qrImg(urlEquipo(e.codigo), 4)}
      <div><span class="codigo">${esc(e.codigo)}</span><p>${esc(e.nombre)}</p><small>LECC · Laboratorio de Ecosistemas y Cambio Climático</small></div></div>`).join('') || vacio('No hay equipos.')}</div>`;
  $('#imprimir').onclick = () => window.print();
}

/* ---------- administración ---------- */
async function vCuentas() {
  const ss = await D.solicitudesCuenta();
  const pend = ss.filter((s) => s.estado === 'pendiente');
  const rev = ss.filter((s) => s.estado !== 'pendiente');
  const ficha = (s) => `<article class="item" data-id="${s.id}">
    <div class="item-cab"><b>${esc(s.nombre)}</b><div>${insignia('solicitud', s.estado)}${s.rol_asignado ? ` <span class="tenue">${esc(ETQ.rol[s.rol_asignado])}</span>` : ''}</div></div>
    <p class="tenue">${esc(s.correo)} · cel. ${esc(s.celular)}</p>
    <p class="tenue">${esc(s.entidad)} · ${esc(s.vinculacion)}${s.grupo ? ` · ${esc(s.grupo)}` : ''}</p>
    <p>${esc(s.motivo)}</p>
    <p class="tenue">Recibida el ${esc(fFecha(s.creada))}</p>
    ${s.estado === 'pendiente' ? `<div class="acciones">
      <select data-rol aria-label="Rol">${Object.entries(ETQ.rol).map(([v, t]) => `<option value="${v}" ${v === 'usuario' ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <button class="btn peq" type="button" data-aprobar>Aprobar y enviar invitación</button>
      <button class="btn peq peligro" type="button" data-rechazar>Rechazar</button></div>` : ''}</article>`;
  $app.innerHTML = `<div class="titulo-fila"><h1>Solicitudes de cuenta</h1><a class="btn sec" href="#/solicitar-cuenta">Registrar a una persona</a></div>
    <section class="tarjeta"><h2>Pendientes (${pend.length})</h2>${pend.length ? pend.map(ficha).join('') : vacio('No hay solicitudes pendientes.')}</section>
    <section class="tarjeta"><h2>Revisadas</h2>${rev.length ? rev.map(ficha).join('') : vacio('Aún no se ha revisado ninguna.')}</section>`;
  $app.onclick = async (ev) => {
    const b = ev.target.closest('[data-aprobar],[data-rechazar]');
    if (!b) return;
    const item = b.closest('[data-id]');
    const id = Number(item.dataset.id);
    if (b.hasAttribute('data-rechazar') && !confirmar(b)) return;
    b.disabled = true;
    try {
      if (b.hasAttribute('data-aprobar')) {
        await D.aprobarCuenta(id, item.querySelector('[data-rol]').value);
        aviso(MODO_DEMO ? 'Cuenta creada (en la versión real se envía una invitación por correo).' : 'Cuenta creada. Se envió la invitación por correo.');
      } else { await D.rechazarCuenta(id); aviso('Solicitud rechazada.'); }
      await vCuentas();
    } catch (e) { aviso(e.message, 'mal'); b.disabled = false; }
  };
}

async function vUsuarios() {
  const us = await D.usuarios();
  $app.innerHTML = `<h1>Usuarios</h1>
    <p class="tenue">Las cuentas nuevas se crean aprobando una <a href="#/admin/cuentas">solicitud de cuenta</a>. Desactivar a alguien le quita el acceso sin borrar su historial.</p>
    <section class="tarjeta tabla-cont"><table class="tabla"><thead><tr><th>Nombre</th><th>Correo</th><th>Entidad</th><th>Rol</th><th>Activo</th></tr></thead><tbody>
    ${us.map((u) => { const yo = u.id === perfil.id; return `<tr data-id="${esc(u.id)}">
      <td>${esc(u.nombre)}</td><td>${esc(u.correo)}</td><td>${esc(u.entidad || '')}</td>
      <td><select data-campo="rol" ${yo ? 'disabled title="No puedes cambiar tu propio rol"' : ''} aria-label="Rol">${Object.entries(ETQ.rol).map(([v, t]) => `<option value="${v}" ${v === u.rol ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
      <td><input type="checkbox" data-campo="activo" ${u.activo ? 'checked' : ''} ${yo ? 'disabled' : ''} aria-label="Activo"></td></tr>`; }).join('')}
    </tbody></table></section>`;
  $app.onchange = async (ev) => {
    const c = ev.target.closest('[data-campo]');
    if (!c) return;
    const id = c.closest('tr').dataset.id;
    const valor = c.type === 'checkbox' ? c.checked : c.value;
    try { await D.actualizarUsuario(id, { [c.dataset.campo]: valor }); aviso('Usuario actualizado.'); }
    catch (e) { aviso(e.message, 'mal'); await vUsuarios(); }
  };
}

async function vEditarEquipo(id) {
  const equipos = await D.equipos();
  const nuevo = id === 'nuevo';
  const e = nuevo ? { estado: 'disponible' } : equipos.find((x) => String(x.id) === id);
  if (!e) return vMensaje('Equipo no encontrado', 'No existe ese equipo.');
  const tipos = [...new Set(equipos.map((x) => x.tipo).filter(Boolean))].sort();
  $app.innerHTML = `<p class="miga"><a href="#/${nuevo ? 'inventario' : 'equipo/' + encodeURIComponent(e.codigo)}">← Volver</a></p>
    <section class="tarjeta angosta"><h1>${nuevo ? 'Nuevo equipo' : 'Editar equipo'}</h1>
    <form id="f">
      <div class="dos">
        ${campo({ etiqueta: 'Código interno', nombre: 'codigo', req: true, valor: e.codigo, attrs: 'pattern="[A-Za-z0-9_\\-]+" placeholder="LECC-001"', ayuda: 'Letras, números y guiones. Es lo que va en el QR.' })}
        ${campo({ etiqueta: 'Estado', nombre: 'estado', tipo: 'select', req: true, valor: e.estado, opciones: Object.entries(ETQ.equipo) })}
      </div>
      ${campo({ etiqueta: 'Nombre', nombre: 'nombre', req: true, valor: e.nombre })}
      ${campo({ etiqueta: 'Tipo', nombre: 'tipo', valor: e.tipo, attrs: 'list="tipos"', ayuda: 'Por ejemplo: analizador de gases, sensor, datalogger.' })}
      <datalist id="tipos">${tipos.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
      <div class="dos">${campo({ etiqueta: 'Marca', nombre: 'marca', valor: e.marca })}${campo({ etiqueta: 'Modelo', nombre: 'modelo', valor: e.modelo })}</div>
      <div class="dos">${campo({ etiqueta: 'Serial', nombre: 'serial', valor: e.serial })}${campo({ etiqueta: 'Ubicación', nombre: 'ubicacion', valor: e.ubicacion })}</div>
      ${campo({ etiqueta: 'Enlace a una foto', nombre: 'foto_url', tipo: 'url', valor: e.foto_url, ayuda: 'Opcional. Más adelante se podrá subir la foto directamente.' })}
      ${campo({ etiqueta: 'Notas', nombre: 'notas', tipo: 'textarea', valor: e.notas })}
      <p class="error"></p><button type="submit" class="btn ancho">Guardar</button>
    </form></section>`;
  alEnviar($('#f'), async (v) => {
    await D.guardarEquipo({ ...v, codigo: v.codigo.trim().toUpperCase(), id: e.id });
    aviso('Equipo guardado.');
    ir('/equipo/' + encodeURIComponent(v.codigo.trim().toUpperCase()));
  });
}

/* ---------- arranque ---------- */
async function iniciar() {
  // Si la página se abrió desde un correo (invitación o recuperación), la dirección trae
  // los datos de la sesión después del "#". Hay que leerlos antes de que el enrutador los pise.
  const hashInicial = location.hash;
  const desdeCorreo = /access_token=|error_description=/.test(hashInicial);
  D = await iniciarDatos();

  if (D.demo) {
    const banda = document.getElementById('banda-demo');
    banda.hidden = false;
    banda.innerHTML = 'Modo demostración: los datos son de ejemplo y se guardan solo en este navegador. <button type="button" class="enlace" id="reiniciar">Reiniciar datos</button>';
    document.getElementById('reiniciar').onclick = () => { D.reiniciar(); perfil = null; ir('/entrar'); };
  }

  if (desdeCorreo) {
    await D.sesion(); // espera a que Supabase procese el enlace
    const destino = /error_description=/.test(hashInicial) ? '#/entrar'
      : /type=(invite|recovery)/.test(hashInicial) ? '#/clave' : '#/inventario';
    history.replaceState(null, '', location.pathname + destino);
    if (destino === '#/entrar') aviso('El enlace no es válido o ya venció. Pide uno nuevo.', 'mal');
  }

  window.addEventListener('hashchange', enrutar);
  enrutar();
}

iniciar();
