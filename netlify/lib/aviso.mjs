// Revisa automáticamente un pedido nuevo y manda un correo de aviso (Resend).
// Variables de entorno en Netlify: RESEND_API_KEY, AVISO_CORREO (correo destino).
import { getStore } from "@netlify/blobs";

const COLORES = /\b(rojo|roja|negro|negra|blanco|blanca|gris|azul|verde|amarillo|naranja|morado|rosado|rosada|rosa|rose|gold|dorado|dorada|plateado|plateada|silver|black|white|grey|gray|red|blue|green|pink|purple|color|mate)\b/i;
const PRECIO = 30000;

const n = (v) => { const x = parseFloat(String(v ?? "").replace(",", ".")); return isNaN(x) ? null : x; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function revisar(p, otros = []) {
  const v = p.vehiculo || {}, c = p.contacto || {};
  const alertas = [], avisos = [], preguntas = [];
  const peso = n(v.peso), vmax = n(v.vmax), pot = n(v.potencia), anio = n(v.anio);
  const serie = String(v.serie || "").trim();
  const hoy = new Date().getFullYear();

  // Ley 2486: exento si peso <= 60 kg, o si pesa más, vmax <= 40 km/h. Potencia <= 1000 W.
  if (peso != null && vmax != null && peso > 60 && vmax > 40) { alertas.push(`No cumple la Ley 2486: ${peso} kg y ${vmax} km/h (si pesa más de 60 kg no puede pasar de 40 km/h).`); preguntas.push(`Nos indicaste un peso de ${peso} kg y una velocidad máxima de ${vmax} km/h. Según la Ley 2486, si el vehículo pesa más de 60 kg su velocidad máxima no puede pasar de 40 km/h. ¿Nos confirmas esos datos? (si tienes la ficha técnica, nos ayuda mucho)`); }
  if (pot != null && pot > 1000) { alertas.push(`Potencia ${pot} W: pasa de 1000 W, no es VELMPU.`); preguntas.push(`Nos indicaste una potencia de ${pot} W. ¿Es la potencia nominal del motor? La ley permite hasta 1000 W nominales.`); }
  if (peso != null && (peso < 5 || peso > 150)) { avisos.push(`Peso raro: ${peso} kg.`); preguntas.push(`¿El peso del vehículo es ${peso} kg? Queremos confirmarlo.`); }
  if (vmax != null && (vmax < 10 || vmax > 80)) { avisos.push(`Velocidad rara: ${vmax} km/h.`); preguntas.push(`¿La velocidad máxima es ${vmax} km/h? Queremos confirmarla.`); }
  if (pot != null && pot < 100) { avisos.push(`Potencia rara: ${pot} W (¿escribió kW?).`); preguntas.push(`La potencia quedó como ${pot} W. ¿Nos confirmas el valor en vatios (W)?`); }
  if (anio != null && (anio < 2005 || anio > hoy + 1)) { avisos.push(`Año raro: ${anio}.`); preguntas.push(`¿El año de fabricación es ${anio}?`); }

  // Serie
  if (!serie) { alertas.push("No escribió número de serie."); preguntas.push("No nos quedó el número de serie. ¿Nos lo envías con una foto de donde aparece en el vehículo?"); }
  else {
    if (serie.length < 6 || serie.length > 28) avisos.push(`Serie con largo raro (${serie.length} caracteres): ${serie}`);
    if (/[^A-Z0-9\-\/ .]/i.test(serie)) avisos.push(`Serie con caracteres raros: ${serie}`);
    if (/[A-Z]{4,}$/i.test(serie.replace(/[\s\-\/.]/g, "")) && /\d/.test(serie)) avisos.push(`La serie termina en varias letras seguidas (casi siempre terminan en números): ${serie} — pedir foto.`);
    if (/(.)\1{4,}/.test(serie)) avisos.push(`Serie con un carácter repetido muchas veces: ${serie}`);
    if (avisos.some((a) => a.startsWith("Serie") || a.startsWith("La serie"))) preguntas.push(`El número de serie quedó como "${serie}". ¿Nos confirmas que está bien? Si puedes, mándanos una foto de la serie en el vehículo para que la placa quede perfecta.`);
    if (/\b(no se|nose|no tiene|n\/a|na|ninguno|xxx)\b/i.test(serie)) { alertas.push(`Serie sin dato real: "${serie}".`); preguntas.push("Necesitamos el número de serie para la placa. ¿Nos envías una foto de donde aparece en el vehículo?"); }
  }

  // Marca / modelo
  if (COLORES.test(v.modelo || "")) { avisos.push(`El modelo trae un color ("${v.modelo}"); normalmente se quita.`); preguntas.push(`El modelo quedó como "${v.modelo}". ¿Lo dejamos así o solo el modelo, sin el color?`); }
  if (COLORES.test(v.marca || "")) { avisos.push(`La marca trae un color ("${v.marca}").`); preguntas.push(`La marca quedó como "${v.marca}". ¿Es así exactamente?`); }
  if (!String(v.marca || "").trim() || !String(v.modelo || "").trim()) { alertas.push("Falta marca o modelo."); preguntas.push("Nos falta la marca o el modelo del vehículo. ¿Nos lo confirmas (ojalá con una foto)?"); }
  if (String(v.marca || "").trim() && String(v.marca).trim().toLowerCase() === String(v.modelo || "").trim().toLowerCase()) { avisos.push("Marca y modelo son iguales."); preguntas.push(`Marca y modelo nos quedaron iguales ("${v.marca}"). ¿Cuál es el modelo exacto?`); }

  // Clase (Anexo 80)
  if (!v.clase) {
    if (v.categoria === "TRICICLO ELÉCTRICO") { alertas.push("Triciclo: confirmar la clase según el Anexo 80 antes de grabar."); }
    else if (vmax != null && vmax > 40) { alertas.push(`Más de 40 km/h (${vmax}): no encaja en las clases VELMPU. Confirmar antes de grabar.`); preguntas.push(`La velocidad máxima quedó como ${vmax} km/h. ¿Es la velocidad de fábrica? Según la norma, los vehículos de este tipo deben ser de máximo 40 km/h.`); }
    else if (v.categoria === "BICICLETA ELÉCTRICA" && (vmax == null || vmax <= 25)) { avisos.push("Bici sin dato de acelerador (pedido anterior al cambio): preguntar."); preguntas.push("¿Tu bicicleta tiene acelerador (puede andar sin pedalear) o el motor solo ayuda mientras pedaleas? Lo necesitamos para la clase de la placa."); }
  }

  // Pago
  const esperado = PRECIO + (p.servicio === "domicilio" ? (p.domicilio?.precio || 0) : 0) + (p.envio?.precio || 0);
  if (p.total != null && p.total !== esperado) avisos.push(`Total del pedido $${p.total} pero se esperaba $${esperado}.`);
  if (!p.comprobante) { alertas.push(p.comprobantePendiente ? "El comprobante no se pudo subir: hay que pedírselo." : "Pedido sin comprobante de pago."); preguntas.push("No nos llegó el comprobante de pago. ¿Nos lo envías por aquí?"); }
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

  return { alertas, avisos, preguntas };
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

  const { alertas, avisos, preguntas } = revisar(registro, otros);
  const v = registro.vehiculo || {}, c = registro.contacto || {};
  const nombre1 = String(c.nombre || "").trim().split(/\s+/)[0] || "";
  const tel = String(c.celular || "").replace(/\D/g, "").replace(/^(\d{3})(\d{3})(\d{4})$/, "$1 $2 $3");
  const msj = preguntas.length ? `${c.nombre || ""} (${tel}):\n\nHola ${nombre1.charAt(0).toUpperCase() + nombre1.slice(1).toLowerCase()}, te saludamos de Bici-LAB 🚲 Recibimos tu pedido de placa ${registro.id}, ¡muchas gracias! Antes de mandarla a grabar queremos confirmar ${preguntas.length > 1 ? "unas cositas" : "algo"}:\n\n${preguntas.length > 1 ? preguntas.map((q, i) => `${i + 1}. ${q}`).join("\n\n") : preguntas[0]}\n\n¡Quedamos atentos!` : "";
  const estadoTxt = alertas.length ? `⚠️ ${alertas.length} por resolver` : preguntas.length ? "❓ hay que preguntarle al cliente" : "✅ todo bien";
  const filas = [
    ["Cliente", `${c.nombre} · ${c.celular}`], ["Clase (Anexo 80)", v.clase || `POR CONFIRMAR — tipo: ${v.categoria || ""}`], ["Tipo", `${v.categoria || ""}${v.acelerador ? (v.acelerador === "si" ? " · con acelerador" : " · sin acelerador") : ""}`], ["Marca / modelo", `${v.marca} / ${v.modelo}`],
    ["Serie", v.serie], ["Año", v.anio], ["Vel. máx.", `${v.vmax} km/h`], ["Potencia", `${v.potencia} W`], ["Peso", `${v.peso} kg`],
    ["Entrega", registro.servicio === "domicilio" ? `Domicilio ${registro.domicilio?.nombre || ""} · ${c.direccion || ""}` : registro.servicio],
    ["Fecha / franja", `${c.fecha || ""} ${c.franja || ""}`], ["Total", `$${(registro.total ?? 0).toLocaleString("es-CO")} (${registro.pago || ""})`],
    ["Ref. pago", c.refPago], ["Nos conoció por", c.canal], ["Origen", registro.origen],
  ];
  const lista = (arr, color) => arr.length ? `<ul style="color:${color}">${arr.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : "";
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px">
<h2 style="margin:0">Pedido nuevo ${esc(registro.id)} — ${estadoTxt}</h2>
${msj ? `<h3>Mensaje para preguntarle al cliente (copiar y enviar)</h3><div style="white-space:pre-wrap;background:#f3f7ff;border:1px solid #c9d8f5;border-radius:6px;padding:12px;font-family:Arial,sans-serif">${esc(msj)}</div>` : "<p><b>No hay nada que preguntarle al cliente.</b></p>"}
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
      subject: `${alertas.length ? "⚠️" : preguntas.length ? "❓" : "✅"} Pedido ${registro.id} · ${c.nombre || ""} · ${v.marca || ""} ${v.modelo || ""}`,
      html, attachments,
    }),
  }).catch(() => {});
}
