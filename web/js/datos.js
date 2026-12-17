// Capa de datos del LECC.
//
// La página nunca habla directamente con la base: siempre pasa por estas funciones.
// Hay dos implementaciones con la misma forma:
//   - crearSupabase(): la real, contra Supabase.
//   - crearDemo():     datos de ejemplo en el navegador, para ver el prototipo sin base.
// Las reglas de negocio de la versión real viven en la base (supabase/01_esquema.sql);
// la demo las imita para que el comportamiento se vea igual.

import { CONFIG } from './config.js';

export const MODO_DEMO = !CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_ANON_KEY;

// Cambios de estado permitidos. Son los mismos que valida la base.
export const TRANSICIONES = {
  prestamo: {
    pendiente: ['aprobada', 'rechazada', 'cancelada'],
    aprobada: ['entregada', 'rechazada', 'cancelada'],
    entregada: ['devuelta'],
  },
  ingreso: {
    pendiente: ['aprobada', 'rechazada', 'cancelada'],
    aprobada: ['realizada', 'rechazada', 'cancelada'],
  },
};

export async function iniciarDatos() {
  return MODO_DEMO ? crearDemo() : crearSupabase();
}

function urlSitio() {
  return CONFIG.URL_SITIO || location.origin + location.pathname;
}

// Convierte los campos de texto vacíos en null, para no guardar cadenas vacías.
function limpiar(obj) {
  const r = {};
  for (const [k, v] of Object.entries(obj)) r[k] = typeof v === 'string' && v.trim() === '' ? null : v;
  return r;
}

/* =====================================================================
   Versión real: Supabase
   ===================================================================== */
async function crearSupabase() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  const sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
  let perfilCache = null;

  const traducir = (error, duplicado) => {
    const m = error?.message || String(error);
    if (/Invalid login credentials/i.test(m)) return 'Correo o contraseña incorrectos.';
    if (error?.code === '23505') return duplicado || 'Ya existe un registro con ese valor.';
    if (error?.code === '42501' || /row-level security/i.test(m)) return 'No tienes permiso para hacer esto.';
    if (/should be at least/i.test(m)) return 'La contraseña es demasiado corta.';
    if (/rate limit/i.test(m)) return 'Demasiados intentos seguidos. Espera unos minutos.';
    return m; // los errores de las reglas de la base ya vienen en español
  };
  const ok = ({ data, error }, duplicado) => {
    if (error) throw new Error(traducir(error, duplicado));
    return data;
  };
  const uid = async () => (await sb.auth.getSession()).data.session?.user.id;

  const SEL_PRESTAMO = '*, equipo:equipos(codigo,nombre), persona:perfiles!prestamos_solicitante_fk(nombre,correo,celular,entidad)';
  const SEL_INGRESO = '*, persona:perfiles!ingresos_solicitante_fk(nombre,correo,celular,entidad)';

  return {
    demo: false,
    async sesion() { return (await sb.auth.getSession()).data.session; },
    async perfil() {
      if (perfilCache) return perfilCache;
      const id = await uid();
      if (!id) return null;
      perfilCache = ok(await sb.from('perfiles').select('*').eq('id', id).maybeSingle());
      return perfilCache;
    },
    async entrar(correo, clave) {
      perfilCache = null;
      ok(await sb.auth.signInWithPassword({ email: correo.trim(), password: clave }));
    },
    async salir() { perfilCache = null; await sb.auth.signOut(); },
    async recuperarClave(correo) { ok(await sb.auth.resetPasswordForEmail(correo.trim(), { redirectTo: urlSitio() })); },
    async cambiarClave(clave) { ok(await sb.auth.updateUser({ password: clave })); },

    async solicitarCuenta(d) {
      ok(await sb.from('solicitudes_cuenta').insert(limpiar(d)), 'Ya hay una solicitud pendiente con ese correo.');
    },

    async equipos() { return ok(await sb.from('equipos').select('*').order('codigo')); },
    async equipo(codigo) { return ok(await sb.from('equipos').select('*').eq('codigo', codigo).maybeSingle()); },
    async guardarEquipo(e) {
      const { id, creado, actualizado, ...resto } = limpiar(e);
      const dup = 'Ya existe un equipo con ese código.';
      if (id) ok(await sb.from('equipos').update(resto).eq('id', id), dup);
      else ok(await sb.from('equipos').insert(resto), dup);
    },

    async prestamos({ mios, equipo_id } = {}) {
      let q = sb.from('prestamos').select(SEL_PRESTAMO).order('creado', { ascending: false });
      if (mios) q = q.eq('solicitante', await uid());
      if (equipo_id) q = q.eq('equipo_id', equipo_id);
      return ok(await q);
    },
    async crearPrestamo(d) { ok(await sb.from('prestamos').insert(limpiar(d))); },
    async actualizarPrestamo(id, cambios) { ok(await sb.from('prestamos').update(limpiar(cambios)).eq('id', id)); },

    async ingresos({ mios } = {}) {
      let q = sb.from('ingresos').select(SEL_INGRESO).order('inicio', { ascending: false });
      if (mios) q = q.eq('solicitante', await uid());
      return ok(await q);
    },
    async crearIngreso(d) { ok(await sb.from('ingresos').insert(limpiar(d))); },
    async actualizarIngreso(id, cambios) { ok(await sb.from('ingresos').update(limpiar(cambios)).eq('id', id)); },

    async solicitudesCuenta() { return ok(await sb.from('solicitudes_cuenta').select('*').order('creada', { ascending: false })); },
    async aprobarCuenta(id, rol) {
      // Crear usuarios exige la llave de administrador, que solo existe en la Edge Function.
      const { data, error } = await sb.functions.invoke('aprobar-cuenta', { body: { solicitud_id: id, rol } });
      if (error) {
        let msg = error.message;
        try { msg = (await error.context.json()).error || msg; } catch { /* sin detalle */ }
        throw new Error(msg);
      }
      return data;
    },
    async rechazarCuenta(id) {
      ok(await sb.from('solicitudes_cuenta')
        .update({ estado: 'rechazada', revisada_por: await uid(), revisada_en: new Date().toISOString() })
        .eq('id', id));
    },

    async usuarios() { return ok(await sb.from('perfiles').select('*').order('nombre')); },
    async actualizarUsuario(id, cambios) { ok(await sb.from('perfiles').update(cambios).eq('id', id)); },
  };
}

/* =====================================================================
   Versión de demostración: datos de ejemplo en el navegador
   ===================================================================== */
function crearDemo() {
  const CLAVE = 'lecc-demo-v1';
  const cargar = () => { try { return JSON.parse(localStorage.getItem(CLAVE)); } catch { return null; } };
  let db = cargar() || semilla();
  const guardar = () => { try { localStorage.setItem(CLAVE, JSON.stringify(db)); } catch { /* sin almacenamiento */ } };

  const ahora = () => new Date().toISOString();
  const nuevoId = () => ++db.seq;
  const yo = () => db.perfiles.find((p) => p.id === db.sesion) || null;
  const esStaff = () => ['administrador', 'encargado'].includes(yo()?.rol);
  const exigir = (cond, msg) => { if (!cond) throw new Error(msg); };
  const persona = (id) => {
    const p = db.perfiles.find((x) => x.id === id);
    return p && { nombre: p.nombre, correo: p.correo, celular: p.celular, entidad: p.entidad };
  };
  const conRelaciones = (r) => {
    const e = db.equipos.find((x) => x.id === r.equipo_id);
    return { ...r, equipo: e && { codigo: e.codigo, nombre: e.nombre }, persona: persona(r.solicitante) };
  };
  const porCampo = (c) => (a, b) => String(b[c]).localeCompare(String(a[c]));
  const espera = () => new Promise((r) => setTimeout(r, 120)); // simula la red

  function cambiarEstado(tipo, reg, cambios) {
    const nuevo = cambios.estado;
    if (!esStaff()) {
      const cancelable = tipo === 'prestamo' ? reg.estado === 'pendiente' : ['pendiente', 'aprobada'].includes(reg.estado) && !reg.entrada_real;
      exigir(reg.solicitante === db.sesion && cancelable && nuevo === 'cancelada', 'Solo puedes cancelar tus solicitudes pendientes.');
      reg.estado = 'cancelada';
      return;
    }
    if (nuevo && nuevo !== reg.estado) {
      exigir((TRANSICIONES[tipo][reg.estado] || []).includes(nuevo), `No se puede pasar de "${reg.estado}" a "${nuevo}".`);
      if (['aprobada', 'rechazada'].includes(nuevo)) { reg.aprobado_por = db.sesion; reg.aprobado_en = ahora(); }
      if (tipo === 'prestamo') {
        const eq = db.equipos.find((x) => x.id === reg.equipo_id);
        if (nuevo === 'entregada') {
          exigir(eq.estado === 'disponible', 'El equipo no está disponible: todavía no se ha devuelto o está en mantenimiento.');
          reg.entregado_en = ahora(); eq.estado = 'prestado';
        }
        if (nuevo === 'devuelta') {
          reg.devuelto_en = ahora();
          eq.estado = cambios.estado_devolucion === 'danado' ? 'danado' : 'disponible';
        }
      }
      if (tipo === 'ingreso' && nuevo === 'realizada' && !cambios.salida_real) reg.salida_real = ahora();
    }
    Object.assign(reg, limpiar(cambios));
  }

  return {
    demo: true,
    reiniciar() { db = semilla(); guardar(); },
    async sesion() { return db.sesion ? { user: { id: db.sesion } } : null; },
    async perfil() { return yo(); },
    async entrar(correo) {
      await espera();
      const p = db.perfiles.find((x) => x.correo === correo.trim().toLowerCase());
      exigir(p, 'Correo o contraseña incorrectos.');
      db.sesion = p.id; guardar();
    },
    async salir() { db.sesion = null; guardar(); },
    async recuperarClave() { await espera(); },
    async cambiarClave() { await espera(); },

    async solicitarCuenta(d) {
      await espera();
      exigir(!db.solicitudes.some((s) => s.estado === 'pendiente' && s.correo === d.correo), 'Ya hay una solicitud pendiente con ese correo.');
      db.solicitudes.push({ ...limpiar(d), id: nuevoId(), estado: 'pendiente', creada: ahora() });
      guardar();
    },

    async equipos() { await espera(); return [...db.equipos].sort((a, b) => a.codigo.localeCompare(b.codigo)); },
    async equipo(codigo) { await espera(); return db.equipos.find((e) => e.codigo === codigo) || null; },
    async guardarEquipo(e) {
      exigir(yo()?.rol === 'administrador', 'Solo el administrador puede editar el inventario.');
      exigir(!db.equipos.some((x) => x.codigo === e.codigo && x.id !== e.id), 'Ya existe un equipo con ese código.');
      if (e.id) Object.assign(db.equipos.find((x) => x.id === e.id), limpiar(e));
      else db.equipos.push({ ...limpiar(e), id: nuevoId(), creado: ahora() });
      guardar();
    },

    async prestamos({ mios, equipo_id } = {}) {
      await espera();
      let r = db.prestamos;
      if (mios || !esStaff()) r = r.filter((p) => p.solicitante === db.sesion);
      if (equipo_id) r = r.filter((p) => p.equipo_id === equipo_id);
      return r.map(conRelaciones).sort(porCampo('creado'));
    },
    async crearPrestamo(d) {
      await espera();
      const e = db.equipos.find((x) => x.id === d.equipo_id);
      exigir(e && ['disponible', 'prestado'].includes(e.estado), 'Este equipo no se puede solicitar en este momento.');
      db.prestamos.push({ ...limpiar(d), id: nuevoId(), solicitante: db.sesion, estado: 'pendiente', creado: ahora() });
      guardar();
    },
    async actualizarPrestamo(id, cambios) {
      await espera();
      cambiarEstado('prestamo', db.prestamos.find((x) => x.id === id), cambios); guardar();
    },

    async ingresos({ mios } = {}) {
      await espera();
      let r = db.ingresos;
      if (mios || !esStaff()) r = r.filter((i) => i.solicitante === db.sesion);
      return r.map(conRelaciones).sort(porCampo('inicio'));
    },
    async crearIngreso(d) {
      await espera();
      exigir(new Date(d.inicio) > new Date(Date.now() - 3600e3), 'La hora de inicio ya pasó.');
      db.ingresos.push({ ...limpiar(d), id: nuevoId(), solicitante: db.sesion, estado: 'pendiente', creado: ahora() });
      guardar();
    },
    async actualizarIngreso(id, cambios) {
      await espera();
      cambiarEstado('ingreso', db.ingresos.find((x) => x.id === id), cambios); guardar();
    },

    async solicitudesCuenta() { await espera(); return [...db.solicitudes].sort(porCampo('creada')); },
    async aprobarCuenta(id, rol) {
      await espera();
      const s = db.solicitudes.find((x) => x.id === id);
      exigir(s && s.estado === 'pendiente', 'La solicitud no existe o ya fue revisada.');
      exigir(!db.perfiles.some((p) => p.correo === s.correo), 'Ya existe un usuario con ese correo.');
      db.perfiles.push({ id: 'u' + nuevoId(), nombre: s.nombre, correo: s.correo, celular: s.celular, entidad: s.entidad,
        vinculacion: s.vinculacion, grupo: s.grupo, rol, activo: true, creado: ahora() });
      Object.assign(s, { estado: 'aprobada', rol_asignado: rol, revisada_por: db.sesion, revisada_en: ahora() });
      guardar();
    },
    async rechazarCuenta(id) {
      await espera();
      Object.assign(db.solicitudes.find((x) => x.id === id), { estado: 'rechazada', revisada_por: db.sesion, revisada_en: ahora() });
      guardar();
    },

    async usuarios() { await espera(); return [...db.perfiles].sort((a, b) => a.nombre.localeCompare(b.nombre)); },
    async actualizarUsuario(id, cambios) {
      exigir(yo()?.rol === 'administrador', 'Solo el administrador puede cambiar usuarios.');
      Object.assign(db.perfiles.find((p) => p.id === id), cambios); guardar();
    },
  };
}

// Datos de ejemplo: todo lo que aparece aquí es inventado.
function semilla() {
  const dia = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const hora = (n, h) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
  const perfil = (id, nombre, correo, rol, entidad, celular) =>
    ({ id, nombre, correo, rol, entidad, celular, vinculacion: 'Investigador', grupo: 'COLFLUX', activo: true, creado: hora(-30, 9) });
  const eq = (id, codigo, nombre, tipo, marca, modelo, serial, estado, ubicacion) =>
    ({ id, codigo, nombre, tipo, marca, modelo, serial, estado, ubicacion, notas: 'Dato de ejemplo', foto_url: null, creado: hora(-30, 9) });

  return {
    seq: 100,
    sesion: null,
    perfiles: [
      perfil('u1', 'Administrador Demo', 'admin@lecc.demo', 'administrador', 'Pontificia Universidad Javeriana', '3000000001'),
      perfil('u2', 'Encargada Demo', 'encargado@lecc.demo', 'encargado', 'Pontificia Universidad Javeriana', '3000000002'),
      perfil('u3', 'Investigador Demo', 'usuario@lecc.demo', 'usuario', 'Universidad de ejemplo', '3000000003'),
    ],
    equipos: [
      eq(1, 'LECC-001', 'Analizador de gases CO₂/CH₄', 'Analizador de gases', 'Marca A', 'Modelo X1', 'SN-0001', 'disponible', 'Estante 1'),
      eq(2, 'LECC-002', 'Cámara de flujo estática', 'Cámara de flujo', 'Fabricación propia', 'CF-30', 'SN-0002', 'prestado', 'Estante 2'),
      eq(3, 'LECC-003', 'Datalogger', 'Registro de datos', 'Marca B', 'DL-1000', 'SN-0003', 'disponible', 'Gabinete A'),
      eq(4, 'LECC-004', 'Sensor de humedad de suelo', 'Sensor', 'Marca C', 'HS-5', 'SN-0004', 'disponible', 'Gabinete A'),
      eq(5, 'LECC-005', 'Termómetro de suelo digital', 'Sensor', 'Marca D', 'TS-2', 'SN-0005', 'mantenimiento', 'Taller'),
      eq(6, 'LECC-006', 'GPS de mano', 'Georreferenciación', 'Marca E', 'G-64', 'SN-0006', 'disponible', 'Gabinete B'),
      eq(7, 'LECC-007', 'Medidor portátil de pH y potencial redox', 'Calidad de agua', 'Marca F', 'PR-3', 'SN-0007', 'disponible', 'Gabinete B'),
    ],
    prestamos: [
      { id: 11, equipo_id: 2, solicitante: 'u3', proyecto: 'Muestreo de ejemplo', destino: 'Páramo de ejemplo',
        fecha_salida: dia(-6), fecha_devolucion_prevista: dia(-1), retira_nombre: 'Investigador Demo', retira_documento: '0000000',
        retira_celular: '3000000003', estado: 'entregada', aprobado_por: 'u2', aprobado_en: hora(-7, 10), entregado_en: hora(-6, 8), creado: hora(-8, 15) },
      { id: 12, equipo_id: 1, solicitante: 'u3', proyecto: 'Campaña de flujos de ejemplo', destino: 'Humedal de ejemplo',
        fecha_salida: dia(2), fecha_devolucion_prevista: dia(5), retira_nombre: 'Investigador Demo', retira_documento: '0000000',
        retira_celular: '3000000003', estado: 'pendiente', creado: hora(-1, 11) },
    ],
    ingresos: [
      { id: 21, solicitante: 'u3', actividad: 'Calibración de sensores (ejemplo)', inicio: hora(1, 9), fin: hora(1, 13),
        acompanantes: 'Estudiante de ejemplo', usa_equipos: true, estado: 'pendiente', creado: hora(-1, 16) },
    ],
    solicitudes: [
      { id: 31, nombre: 'Persona de Ejemplo', correo: 'persona@ejemplo.com', celular: '3000000009', entidad: 'Universidad de ejemplo',
        vinculacion: 'Estudiante de posgrado', grupo: 'COLFLUX', motivo: 'Necesito solicitar equipos para mi trabajo de campo.',
        acepta_datos: true, estado: 'pendiente', creada: hora(-2, 10) },
    ],
  };
}
