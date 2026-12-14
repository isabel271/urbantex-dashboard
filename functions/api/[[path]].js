// Servidor del dashboard del equipo (Cloudflare Pages Functions).
// Recibe cada clic del equipo y lo guarda en el repositorio de GitHub (rama main, carpeta data/),
// el mismo lugar que leen y escriben las tareas automáticas.
//
// Variables de entorno (se configuran en Cloudflare, nunca en el repositorio):
//   GITHUB_TOKEN   clave de GitHub con permiso de lectura y escritura de contenidos en el repositorio
//   SECRETO        texto largo al azar para firmar las sesiones
//   CLAVE_COORDINACION, CLAVE_YENI, CLAVE_DOMINGO, CLAVE_GABY   clave de entrada de cada persona
//   REPO (opcional, por defecto isabel271/urbantex-dashboard)   RAMA_DATOS (opcional, por defecto main)

export const PERSONAS = {
  coordinacion: "Coordinación (PM)",
  yeni: "Yeni",
  domingo: "Domingo",
  gaby: "Gaby",
};

// Nombre con que aparece cada persona en el plan de la semana (compromisos.json).
const EN_COMPROMISOS = {
  coordinacion: ["Coordinación (PM)"],
  yeni: ["Yeni", "Yeni y Domingo"],
  domingo: ["Domingo", "Yeni y Domingo"],
  gaby: ["Gaby"],
};

export const CAMPOS_EDITABLES = [
  "titulo", "gancho", "ganchos_alternativos", "material_link", "texto_pantalla", "desarrollo", "idea", "cierre", "material",
  "caption_instagram", "caption_tiktok", "titulo_youtube", "texto_linkedin", "estado_whatsapp",
];

// Archivos que el dashboard lee frescos desde el servidor.
export const LECTURA = ["inventario", "aprobaciones", "compromisos", "equipo_comentarios", "equipo_historial"];

const SESION_DIAS = 30;
const enc = new TextEncoder();

// ---------- utilidades ----------
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
function b64url(bytes) {
  let s = ""; bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlText(t) { return b64url(enc.encode(t)); }
function textFromB64url(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "=";
  const bin = atob(s); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
function utf8ToB64(text) {
  const bytes = enc.encode(text); let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToUtf8(b64) {
  const bin = atob(b64.replace(/\n/g, "")); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data))));
}
function igualSeguro(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const ahora = () => new Date().toISOString();
const texto = (v, max = 8000) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").slice(0, max) : "");
export const linkDriveValido = (u) => typeof u === "string" && /^https:\/\/(drive|docs)\.google\.com\/[^\s]+$/.test(u.trim());

// ---------- sesiones ----------
export async function crearSesion(env, persona) {
  const cuerpo = b64urlText(JSON.stringify({ p: persona, exp: Date.now() + SESION_DIAS * 86400000 }));
  return cuerpo + "." + (await hmac(env.SECRETO, cuerpo));
}
export async function leerSesion(env, token) {
  if (!token || !env.SECRETO) return null;
  const [cuerpo, firma] = String(token).split(".");
  if (!cuerpo || !firma) return null;
  if (!igualSeguro(firma, await hmac(env.SECRETO, cuerpo))) return null;
  try {
    const d = JSON.parse(textFromB64url(cuerpo));
    if (!PERSONAS[d.p] || !(d.exp > Date.now())) return null;
    return d.p;
  } catch (e) { return null; }
}

// ---------- GitHub ----------
function gh(env) {
  const repo = env.REPO || "isabel271/urbantex-dashboard";
  const rama = env.RAMA_DATOS || "main";
  const base = "https://api.github.com/repos/" + repo + "/contents/data/";
  const headers = {
    authorization: "Bearer " + env.GITHUB_TOKEN,
    accept: "application/vnd.github+json",
    "user-agent": "urbantex-dashboard-equipo",
    "x-github-api-version": "2022-11-28",
  };
  return {
    async leer(id) {
      const r = await (env.FETCH || fetch)(base + id + ".json?ref=" + rama, { headers });
      if (r.status === 404) return { datos: { rows: [] }, sha: null };
      if (!r.ok) throw new Error("GitHub respondió " + r.status + " al leer " + id);
      const j = await r.json();
      let contenido = j.content;
      if (!contenido && j.download_url) contenido = utf8ToB64(await (await (env.FETCH || fetch)(j.download_url, { headers })).text());
      return { datos: JSON.parse(b64ToUtf8(contenido)), sha: j.sha };
    },
    async escribir(id, datos, sha, mensaje) {
      const cuerpo = { message: mensaje, content: utf8ToB64(JSON.stringify(datos)), branch: rama };
      if (sha) cuerpo.sha = sha;
      const r = await (env.FETCH || fetch)(base + id + ".json", { method: "PUT", headers, body: JSON.stringify(cuerpo) });
      if (r.status === 409 || r.status === 422) return false; // alguien escribió antes: se reintenta
      if (!r.ok) throw new Error("GitHub respondió " + r.status + " al guardar " + id);
      return true;
    },
  };
}
const filas = (d) => (Array.isArray(d) ? d : d && Array.isArray(d.rows) ? d.rows : []);
function conFilas(d, rows) { if (Array.isArray(d)) return rows; d = d || {}; d.rows = rows; return d; }

async function modificar(env, id, mensaje, cambiar) {
  const g = gh(env);
  for (let intento = 0; intento < 4; intento++) {
    const { datos, sha } = await g.leer(id);
    const rows = filas(datos);
    const resultado = cambiar(rows);
    if (resultado && resultado.error) return resultado;
    if (await g.escribir(id, conFilas(datos, rows), sha, mensaje)) return resultado || { ok: true };
  }
  return { error: "Otra persona guardó al mismo tiempo. Vuelve a intentarlo.", status: 409 };
}

async function registrar(env, persona, accion, codigo, detalle) {
  try {
    await modificar(env, "equipo_historial", "Equipo · historial", (rows) => {
      rows.push({ at: ahora(), quien: PERSONAS[persona], accion, codigo: codigo || null, detalle: detalle || null });
      if (rows.length > 400) rows.splice(0, rows.length - 400);
    });
  } catch (e) { /* el historial no debe frenar la acción principal */ }
}

// ---------- acciones ----------
const PUEDE = {
  aprobar: ["coordinacion", "yeni", "domingo"],
  deshacer: ["coordinacion", "yeni", "domingo"],
  editar: ["coordinacion", "yeni", "domingo"],
  grabado: ["coordinacion", "domingo"],
  entregado: ["coordinacion", "gaby"],
  publicar: ["coordinacion"],
  comentar: ["coordinacion", "yeni", "domingo", "gaby"],
  tarea: ["coordinacion", "yeni", "domingo", "gaby"],
};
const TIPOS_APROBACION = { guion: ["coordinacion", "yeni", "domingo"], caption: ["coordinacion", "yeni", "domingo"], video: ["coordinacion", "domingo"] };

const NOMBRE_TIPO = { guion: "el guion", caption: "los textos", video: "el video final" };

export async function accion(env, persona, b) {
  const tipo = b && b.accion;
  if (!PUEDE[tipo]) return { error: "Acción desconocida.", status: 400 };
  if (!PUEDE[tipo].includes(persona)) return { error: "Esta acción no está habilitada para " + PERSONAS[persona] + ".", status: 403 };
  const quien = PERSONAS[persona];
  const codigo = texto(b.codigo, 40);

  // Comprueba que la pieza exista (salvo para tareas).
  async function conPieza(mensaje, fn) {
    return modificar(env, "inventario", mensaje, (rows) => {
      const r = rows.find((x) => x.codigo === codigo);
      if (!r) return { error: "No encontré la pieza " + codigo + ".", status: 404 };
      return fn(r) || { ok: true };
    });
  }

  if (tipo === "aprobar" || tipo === "deshacer") {
    const t = b.tipo;
    if (!TIPOS_APROBACION[t] || !TIPOS_APROBACION[t].includes(persona)) return { error: "No puedes aprobar " + (NOMBRE_TIPO[t] || "eso") + ".", status: 403 };
    const inv = await gh(env).leer("inventario");
    if (!filas(inv.datos).some((x) => x.codigo === codigo)) return { error: "No encontré la pieza " + codigo + ".", status: 404 };
    const msg = "Equipo · " + quien + ": " + (tipo === "aprobar" ? "aprobó " : "quitó su aprobación de ") + NOMBRE_TIPO[t] + " de " + codigo;
    const res = await modificar(env, "aprobaciones", msg, (rows) => {
      const i = rows.findIndex((a) => a.codigo === codigo && a.tipo === t && a.persona === persona);
      if (tipo === "aprobar") { if (i < 0) rows.push({ codigo, tipo: t, persona, by: quien, at: ahora() }); }
      else {
        if (i >= 0) rows.splice(i, 1);
        else if (persona === "coordinacion") { for (let k = rows.length - 1; k >= 0; k--) if (rows[k].codigo === codigo && rows[k].tipo === t) rows.splice(k, 1); }
      }
    });
    if (!res.error) await registrar(env, persona, tipo === "aprobar" ? "Aprobó " + NOMBRE_TIPO[t] : "Quitó su aprobación de " + NOMBRE_TIPO[t], codigo);
    return res;
  }

  if (tipo === "editar") {
    const campos = b.campos && typeof b.campos === "object" ? b.campos : {};
    const cambios = {};
    Object.keys(campos).forEach((k) => { if (CAMPOS_EDITABLES.includes(k)) cambios[k] = texto(campos[k]); });
    if (!Object.keys(cambios).length) return { error: "No hay cambios para guardar.", status: 400 };
    let cambiados = [];
    const res = await conPieza("Equipo · " + quien + ": editó " + codigo, (r) => {
      if (r.estado === "Publicado") return { error: "La pieza ya está publicada: no se edita.", status: 409 };
      cambiados = Object.keys(cambios).filter((k) => (r[k] || "") !== cambios[k]);
      if (!cambiados.length) return { error: "No hay cambios para guardar.", status: 400 };
      cambiados.forEach((k) => { r[k] = cambios[k] || null; });
      r.editado = { at: ahora(), by: quien, campos: cambiados };
    });
    if (res.error) return res;
    // Si cambió el guion o los textos, las aprobaciones anteriores ya no valen.
    const tocaGuion = cambiados.some((k) => ["titulo", "gancho", "texto_pantalla", "desarrollo", "idea", "cierre", "material"].includes(k));
    const tocaTextos = cambiados.some((k) => k.startsWith("caption_") || ["titulo_youtube", "texto_linkedin", "estado_whatsapp"].includes(k));
    if (tocaGuion || tocaTextos) {
      await modificar(env, "aprobaciones", "Equipo · aprobaciones de " + codigo + " reiniciadas por edición", (rows) => {
        for (let k = rows.length - 1; k >= 0; k--) {
          const a = rows[k];
          if (a.codigo !== codigo || a.persona === persona) continue;
          if ((a.tipo === "guion" && tocaGuion) || (a.tipo === "caption" && tocaTextos)) rows.splice(k, 1);
        }
      });
    }
    await registrar(env, persona, "Editó " + cambiados.join(", "), codigo);
    return { ok: true, campos: cambiados };
  }

  if (tipo === "grabado" || tipo === "entregado") {
    const link = texto(b.link, 500).trim();
    if (tipo === "entregado" && !linkDriveValido(link)) return { error: "Pega el link del video final en el Drive (empieza con https://drive.google.com/).", status: 400 };
    if (link && !linkDriveValido(link)) return { error: "El link tiene que ser del Drive (https://drive.google.com/…).", status: 400 };
    const res = await conPieza("Equipo · " + quien + ": " + (tipo === "grabado" ? "grabó " : "entregó el video de ") + codigo, (r) => {
      if (tipo === "grabado") r.grabado = { at: ahora(), by: quien, link: link || null };
      else r.video_final = { at: ahora(), by: quien, link };
    });
    if (!res.error) await registrar(env, persona, tipo === "grabado" ? "Marcó como grabado" : "Entregó el video final", codigo, link || null);
    return res;
  }

  if (tipo === "publicar") {
    const deshacer = !!b.deshacer;
    const res = await conPieza("Equipo · " + quien + ": " + (deshacer ? "canceló la publicación de " : "aprobó publicar ") + codigo, (r) => {
      if (deshacer) { r.publicar = null; return; }
      if (r.estado === "Publicado") return { error: "La pieza ya está publicada.", status: 409 };
      const esLinkedin = /linkedin/i.test(r.formato || "");
      const video = esLinkedin ? (r.material_link || null) : ((r.video_final && r.video_final.link) || r.link_drive);
      if (!esLinkedin && !linkDriveValido(video || "")) return { error: "Falta el video final en el Drive.", status: 409 };
      r.publicar = { at: ahora(), by: quien, video };
    });
    if (!res.error) await registrar(env, persona, deshacer ? "Canceló la publicación" : "Aprobó publicar", codigo);
    return res;
  }

  if (tipo === "comentar") {
    const t = texto(b.texto, 2000).trim();
    if (!t) return { error: "Escribe el comentario.", status: 400 };
    const res = await modificar(env, "equipo_comentarios", "Equipo · comentario de " + quien + (codigo ? " en " + codigo : ""), (rows) => {
      rows.push({ at: ahora(), quien, codigo: codigo || null, texto: t });
    });
    if (!res.error) await registrar(env, persona, "Comentó", codigo, t.slice(0, 140));
    return res;
  }

  if (tipo === "tarea") {
    const semana = texto(b.semana, 12), orden = Number(b.orden), nombre = texto(b.persona, 60);
    const hecho = b.hecho !== false;
    if (persona !== "coordinacion" && !EN_COMPROMISOS[persona].includes(nombre)) return { error: "Solo puedes marcar tus propias tareas.", status: 403 };
    let tarea = "";
    const res = await modificar(env, "compromisos", "Equipo · " + quien + ": tarea " + (hecho ? "hecha" : "pendiente"), (rows) => {
      const r = rows.find((x) => String(x.semana) === semana && x.persona === nombre && Number(x.orden) === orden);
      if (!r) return { error: "No encontré esa tarea.", status: 404 };
      tarea = r.tarea;
      r.estado = hecho ? "Hecho" : "Pendiente";
      r.evidencia = hecho ? "Marcada como hecha por " + quien + " en el dashboard (" + ahora().slice(0, 10) + ")." : null;
    });
    if (!res.error) await registrar(env, persona, hecho ? "Marcó una tarea como hecha" : "Volvió una tarea a pendiente", null, String(tarea).slice(0, 140));
    return res;
  }
  return { error: "Acción desconocida.", status: 400 };
}

// ---------- entrada ----------
export async function onRequest(context) {
  const { request, env } = context;
  const ruta = new URL(request.url).pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");
  try {
    if (!env.GITHUB_TOKEN || !env.SECRETO) return json({ error: "Falta configurar el servidor (GITHUB_TOKEN o SECRETO)." }, 500);

    if (ruta === "entrar" && request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      const p = String(b.persona || "");
      const clave = env["CLAVE_" + p.toUpperCase()];
      if (!PERSONAS[p] || !clave || !igualSeguro(String(b.clave || ""), clave)) {
        await new Promise((r) => setTimeout(r, 600));
        return json({ error: "La clave no coincide." }, 401);
      }
      return json({ token: await crearSesion(env, p), persona: p, nombre: PERSONAS[p] });
    }

    const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const persona = await leerSesion(env, token);
    if (!persona) return json({ error: "Tu sesión venció. Vuelve a entrar con tu clave." }, 401);

    if (ruta === "yo") return json({ persona, nombre: PERSONAS[persona] });

    if (ruta === "datos" && request.method === "GET") {
      const g = gh(env); const out = {};
      await Promise.all(LECTURA.map(async (id) => { try { out[id] = filas((await g.leer(id)).datos); } catch (e) { out[id] = null; } }));
      return json(out);
    }

    if (ruta === "accion" && request.method === "POST") {
      const b = await request.json().catch(() => null);
      const res = await accion(env, persona, b || {});
      if (res && res.error) return json({ error: res.error }, res.status || 400);
      return json(res || { ok: true });
    }
    return json({ error: "Ruta no encontrada." }, 404);
  } catch (e) {
    return json({ error: "No se pudo guardar: " + (e && e.message ? e.message : "error del servidor") }, 502);
  }
}
