/**
 * POST /api/tickets/responder   (atendente logado)
 * body: { ticket_id, corpo }
 * Envia a resposta por e-mail (Resend) ao contato, com Reply-To do inbound
 * (mão dupla) e [protocolo] no assunto, registra na thread e marca respondido.
 *
 * Vars: SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY,
 *       RESEND_API_KEY, RESEND_FROM, TICKETS_INBOUND_ADDR
 */
export function onRequestOptions() { return new Response(null, { status: 204, headers: cors() }); }

export async function onRequestPost({ request, env }) {
  const who = await usuario(env, request);
  if (!who) return json({ ok: false, erro: "nao_autorizado" }, 401);
  if (!env.RESEND_API_KEY) return json({ ok: false, erro: "falta RESEND_API_KEY" }, 200);

  let b = {}; try { b = await request.json(); } catch {}
  const ticket_id = (b.ticket_id || "").toString();
  const corpo = (b.corpo || "").toString().trim();
  if (!ticket_id || !corpo) return json({ ok: false, erro: "vazio" }, 200);

  const tA = await rest(env, "GET", `/rest/v1/tickets?id=eq.${ticket_id}&select=id,protocolo,email,nome,tema_label`);
  const t = Array.isArray(tA) ? tA[0] : null;
  if (!t || !t.email) return json({ ok: false, erro: "ticket_sem_email" }, 200);

  // nome do atendente
  let autor_nome = null;
  try {
    const email = who.email;
    const c = await rest(env, "GET", `/rest/v1/colaboradores?email=ilike.${encodeURIComponent(email)}&select=nome&limit=1`);
    if (Array.isArray(c) && c[0]) autor_nome = c[0].nome;
  } catch {}

  const assunto = `[${t.protocolo}] ${t.tema_label || "Contato"}`;
  const htmlCorpo = esc(corpo).replace(/\n/g, "<br>");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#2b2016;line-height:1.55">
    <div>${htmlCorpo}</div>
    <p style="color:#B45F02;font-weight:bold;margin-top:18px">Equipe Silêncio que Grita</p>
    <p style="color:#9b8a7d;font-size:12px;margin-top:10px">Para responder, basta responder a este e-mail. Protocolo ${t.protocolo}.</p>
  </div>`;

  let erro = null, resendId = null;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: remetente(env.RESEND_FROM),
        to: [t.email],
        reply_to: replyTo(env, t.id),
        subject: assunto,
        html,
        headers: { "In-Reply-To": `<${t.protocolo}@silencioquegrita.com>`, "References": `<${t.protocolo}@silencioquegrita.com>` },
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) erro = `resend ${r.status}: ${JSON.stringify(d).slice(0, 180)}`;
    resendId = d && d.id ? d.id : null;
  } catch (e) { erro = String(e).slice(0, 180); }

  if (erro) return json({ ok: false, erro }, 200);

  const agora = new Date().toISOString();
  await rest(env, "POST", "/rest/v1/ticket_mensagens", {
    ticket_id: t.id, direcao: "out", de_email: fromEmail(env.RESEND_FROM), para_email: t.email,
    corpo, resend_id: resendId, autor_id: who.id || null, autor_nome,
  }, { Prefer: "return=minimal" });
  await rest(env, "PATCH", `/rest/v1/tickets?id=eq.${t.id}`, {
    status: "aguardando", ultimo_texto: corpo, ultimo_em: agora, ultimo_direcao: "out", nao_lidas: 0,
  }, { Prefer: "return=minimal" });
  try { await rest(env, "POST", "/rest/v1/ticket_eventos", { ticket_id: t.id, tipo: "sistema", descricao: "Resposta enviada por e-mail.", autor_id: who.id || null, autor_nome }, { Prefer: "return=minimal" }); } catch {}

  return json({ ok: true, resend_id: resendId });
}

async function usuario(env, request) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  try { const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: "Bearer " + token } }); return r.ok ? await r.json() : null; } catch { return null; }
}
function inboundAddr(env) { return (env.TICKETS_INBOUND_ADDR || "atendimento@silencioquegrita.com").trim(); }
function replyTo(env, id) { const base = inboundAddr(env); const i = base.indexOf("@"); return i < 0 ? base : base.slice(0, i) + "+" + id + base.slice(i); }
function fromEmail(raw) { const s = String(raw || "").trim(); const m = s.match(/<([^>]+)>/); return (m ? m[1] : s).trim(); }
function remetente(raw) { const email = fromEmail(raw); return email ? `Silêncio que Grita <${email}>` : String(raw || ""); }
async function rest(env, method, path, body, extra) {
  const r = await fetch(env.SUPABASE_URL + path, {
    method, headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_KEY, "Content-Type": "application/json", ...(extra || {}) },
    body: body ? JSON.stringify(body) : undefined });
  const x = await r.text(); try { return x ? JSON.parse(x) : null; } catch { return null; }
}
function esc(s){ return String(s==null?"":s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }
function cors() { return { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST,OPTIONS", "Access-Control-Allow-Headers": "content-type,authorization" }; }
function json(o, s) { return new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json", ...cors() } }); }
