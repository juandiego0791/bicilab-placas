// Revisa automáticamente un pedido nuevo y manda un correo de aviso (Resend).
// Variables de entorno en Netlify: RESEND_API_KEY, AVISO_CORREO (correo destino).
import { getStore } from "@netlify/blobs";

const COLORES = /\b(rojo|roja|negro|negra|blanco|blanca|gris|azul|verde|amarillo|naranja|morado|rosado|rosada|rosa|rose|gold|dorado|dorada|plateado|plateada|silver|black|white|grey|gray|red|blue|green|pink|purple|color|mate)\b/i;
const PRECIO = 30000;

const n = (v) => { const x = parseFloat(String(v ?? "").replace(",", ".")); return isNaN(x) ? null : x; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function revisar(p, otros = []) {
  const v = p.vehiculo || {}, c = p.contacto || {};
  const alertas = [], avisos = [];
  const peso = n(v.peso), vmax = n(v.vmax), pot = n(v.potencia), anio = n(v.anio);
  const serie = String(v.serie || "").trim();
  const hoy = new Date().getFullYear();

  // Ley 2486: exento si peso <= 60 kg, o si pesa más, vmax <= 40 km/h. Potencia <= 1000 W.
  if (peso != null && vmax != null && peso > 60 && vmax > 40) alertas.push(`No cumple la Ley 2486: ${peso} kg y ${vmax} km/h (si pesa más de 60 kg no puede pasar de 40 km/h).`);
  if (pot != null && pot > 1000) alertas.push(`Potencia ${pot} W: pasa de 1000 W, no es VELMPU.`);
  if (peso != null && (peso < 5 || peso > 150)) avisos.push(`Peso raro: ${peso} kg.`);
  if (vmax != null && (vmax < 10 || vmax > 80)) avisos.push(`Velocidad rara: ${vmax} km/h.`);
  if (pot != null && pot < 100) avisos.push(`Potencia rara: ${pot} W (¿escribió kW?).`);
  if (anio != null && (anio < 2005 || anio > hoy + 1)) avisos.push(`Año raro: ${anio}.`);

  // Serie
  if (!serie) alertas.push("No escribió número de serie.");
  else {
    if (serie.length < 6 || serie.length > 28) avisos.push(`Serie con largo raro (${serie.length} caracteres): ${serie}`);
    if (/[^A-Z0-9\-\/ .]/i.test(serie)) avisos.push(`Serie con caracteres raros: ${serie}`);
    if (/[A-Z]{4,}$/i.test(serie.replace(/[\s\-\/.]/g, "")) && /\d/.test(serie)) avisos.push(`La serie termina en varias letras seguidas (casi siempre terminan en números): ${serie} — pedir foto.`);
    if (/(.)\1{4,}/.test(serie)) avisos.push(`Serie con un carácter repetido muchas veces: ${serie}`);
    if (/\b(no se|nose|no tiene|n\/a|na|ninguno|xxx)\b/i.test(serie)) alertas.push(`Serie sin dato real: "${serie}".`);
  }

  // Marca / modelo
  if (COLORES.test(v.modelo || "")) avisos.push(`El modelo trae un color ("${v.modelo}"); normalmente se quita.`);
  if (COLORES.test(v.marca || "")) avisos.push(`La marca trae un color ("${v.marca}").`);
  if (!String(v.marca || "").trim() || !String(v.modelo || "").trim()) alertas.push("Falta marca o modelo.");
  if (String(v.marca || "").trim() && String(v.marca).trim().toLowerCase() === String(v.modelo || "").trim().toLowerCase()) avisos.push("Marca y modelo son iguales.");

  // Pago
  const esperado = PRECIO + (p.servicio === "domicilio" ? (p.domicilio?.precio || 0) : 0) + (p.envio?.precio || 0);
  if (p.total != null && p.total !== esperado) avisos.push(`Total del pedido $${p.total} pero se esperaba $${esperado}.`);
  if (!p.comprobante) alertas.push(p.comprobantePendiente ? "El comprobante no se pudo subir: hay que pedírselo." : "Pedido sin comprobante de pago.");
  else avisos.push(`Verificar en el comprobante adjunto que el valor sea $${(p.total ?? esperado).toLocaleString("es-CO")}.`);

  // Notas e instalación
  if (String(c.notas || "").trim()) avisos.push(`Notas del cliente: "${c.notas}"`);
  if (/instal/i.test(c.notas || "")) avisos.push("Pidió instalación.");

  // Repetidos
  const s = serie.toUpperCase().replace(/[\s\-\/.]/g, "");
  const mismaSerie = otros.filter((o) => s && String(o.vehiculo?.serie || "").toUpperCase().replace(/[\s\-\/.]/g, "") === s);
  if (mismaSerie.length) alertas.push(`Serie repetida con: ${mismaSerie.map((o) => `${o.id} (${o.estado || ""})`).join(", ")} — ¿duplicado o reposición?`);
  const cel = String(c.celular || "").replace(/\D/g, "").slice(-10);
  const mismoCel = otros.filter((o) => cel && String(o.contacto?.celular || "").replace(/\D/g, "").slice(-10) === cel && !mismaSerie.includes(o));
  if (mismoCel.length) avisos.push(`El mismo celular tiene otros pedidos: ${mismoCel.map((o) => `${o.id} ${o.vehiculo?.marca || ""} ${o.vehiculo?.modelo || ""}`).join("; ")} — revisar si es repetido.`);

  return { alertas, avisos };
}

export async function avisar(registro, fileBuf) {
  const key = process.env.RESEND_API_KEY, to = process.env.AVISO_CORREO;
  if (!key || !to) return;

  let otros = [];
  try {
    const st = getStore("pedidos");
    const { blobs } = await st.list();
    otros = (await Promise.all(blobs.filter((b) => b.key !== registro.id).map((b) => st.get(b.key, { type: "json" }).catch(() => null)))).filter(Boolean);
  } catch {}

  const { alertas, avisos } = revisar(registro, otros);
  const v = registro.vehiculo || {}, c = registro.contacto || {};
  const estadoTxt = alertas.length ? `⚠️ ${alertas.length} por resolver` : "✅ sin problemas graves";
  const filas = [
    ["Cliente", `${c.nombre} · ${c.celular}`], ["Clase", v.categoria], ["Marca / modelo", `${v.marca} / ${v.modelo}`],
    ["Serie", v.serie], ["Año", v.anio], ["Vel. máx.", `${v.vmax} km/h`], ["Potencia", `${v.potencia} W`], ["Peso", `${v.peso} kg`],
    ["Entrega", registro.servicio === "domicilio" ? `Domicilio ${registro.domicilio?.nombre || ""} · ${c.direccion || ""}` : registro.servicio],
    ["Fecha / franja", `${c.fecha || ""} ${c.franja || ""}`], ["Total", `$${(registro.total ?? 0).toLocaleString("es-CO")} (${registro.pago || ""})`],
    ["Ref. pago", c.refPago], ["Nos conoció por", c.canal], ["Origen", registro.origen],
  ];
  const lista = (arr, color) => arr.length ? `<ul style="color:${color}">${arr.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : "";
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px">
<h2 style="margin:0">Pedido nuevo ${esc(registro.id)} — ${estadoTxt}</h2>
${alertas.length ? "<h3>Por resolver</h3>" + lista(alertas, "#b00020") : ""}
${avisos.length ? "<h3>Revisar</h3>" + lista(avisos, "#7a4b00") : ""}
<table cellpadding="4" style="border-collapse:collapse">${filas.map(([k, val]) => `<tr><td style="color:#666">${esc(k)}</td><td><b>${esc(val)}</b></td></tr>`).join("")}</table>
<p><a href="https://bicilab-placas.netlify.app/admin.html">Abrir panel</a></p></div>`;

  const attachments = [];
  if (fileBuf && registro.comprobante && fileBuf.byteLength < 6 * 1024 * 1024) {
    const ext = (registro.comprobante.type || "").split("/")[1] || "bin";
    attachments.push({ filename: `comprobante-${registro.id}.${ext.replace("jpeg", "jpg")}`, content: Buffer.from(fileBuf).toString("base64") });
  }

  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: "Pedidos Bici-LAB <onboarding@resend.dev>", to: [to],
      subject: `${alertas.length ? "⚠️" : "✅"} Pedido ${registro.id} · ${c.nombre || ""} · ${v.marca || ""} ${v.modelo || ""}`,
      html, attachments,
    }),
  }).catch(() => {});
}
