/**
 * POST /api/tickets/inbound?key=TICKETS_INBOUND_KEY
 * Webhook de ENTRADA (Resend "email.received"): a resposta do contato volta
 * pro ticket. Roteia pelo endereço com +<ticket_id>, pelo [protocolo] no
 * assunto, ou pelo e-mail do remetente (ticket aberto mais recente).
 *
 * Vars: SUPABASE_URL, SUPABASE_SERVICE_KEY, RESEND_API_KEY, TICKETS_INBOUND_KEY
 */
import { dispararEvento } from "../push/disparo.js";

export function onRequestOptions() { return new Response(null, { status: 204, headers: cors() }); }
export function onRequestGet({ request, env }) {
  const key = new URL(request.url).searchParams.get("key") || "";
  if (!env.TICKETS_INBOUND_KEY || key !== env.TICKETS_INBOUND_KEY) return json({ ok: false }, 401);
  return json({ ok: true, pronto: true });
}

export async function onRequestPost({ request, env }) {
  const key = new URL(request.url).searchParams.get("key") || "";
  if (!env.TICKETS_INBOUND_KEY || key !== env.TICKETS_INBOUND_KEY) return json({ ok: false, erro: "nao_autorizado" }, 401);

  let body = {}; try { body = await request.json(); } catch { return json({ ok: true, ignorado: "corpo" }); }
  const data = body.data || body.email || body;        // tolera formatos
  const tipo = (body.type || "").toString();
  if (tipo && !/received|inbound/i.test(tipo)) return json({ ok: true, ignorado: tipo });

  const fromEmail = addr(data.from || data.sender || "");
  const tos = []
    .concat(data.to || [])
    .concat(data.recipient || [])
    .concat(data.headers && data.headers.to ? [data.headers.to] : [])
    .map(addr).filter(Boolean);
  const subject = (data.subject || "").toString();
  const msgId = data.id || data.email_id || data.inbound_id || null;

  // trava anti-loop/lixo: ignora a própria resposta da equipe e remetentes automáticos
  const fromLow = (fromEmail || "").toLowerCase();
  const base = (env.TICKETS_INBOUND_ADDR || "atendimento@silencioquegrita.com").toLowerCase().replace(/\+[^@]*(?=@)/, "");
  const nosso = (env.RESEND_FROM || "").toLowerCase().match(/<([^>]+)>/)?.[1] || (env.RESEND_FROM || "").toLowerCase().trim();
  if (fromLow && (fromLow === base || (nosso && fromLow === nosso) || /(mailer-daemon|no-?reply|postmaster|do-?not-?reply)@/i.test(fromLow))) {
    return json({ ok: true, ignorado: "remetente_filtrado", from: fromLow });
  }

  // corpo: tenta no payload; se não vier, busca na Inbound API do Resend
  let corpo = textoDe(data);
  if (!corpo && msgId && env.RESEND_API_KEY) {
    corpo = await buscarCorpoResend(env, msgId);
  }
  corpo = (corpo || "").trim();
  corpo = limparCitacao(corpo).slice(0, 8000);
  if (!corpo) corpo = "(mensagem sem texto)";

  // 1) acha o ticket
  let ticketId = null;
  for (const to of tos) { const m = to.match(/\+([0-9a-f-]{32,36})@/i); if (m) { ticketId = m[1]; break; } }
  let ticket = null;
  if (ticketId) ticket = await buscarTicket(env, `id=eq.${ticketId}`);
  if (!ticket) { const mp = subject.match(/SQG-[A-Z0-9]+/i); if (mp) ticket = await buscarTicket(env, `protocolo=eq.${encodeURIComponent(mp[0].toUpperCase())}`); }
  if (!ticket && fromEmail) ticket = await buscarTicket(env, `email=eq.${encodeURIComponent(fromEmail.toLowerCase())}&status=neq.concluido&order=criado_em.desc`);

  // nenhum ticket: é um e-mail NOVO chegando no atendimento@ → cria ticket
  if (!ticket) {
    if (!fromEmail) return json({ ok: true, ignorado: "sem_remetente" });
    ticket = await criarTicketDeEmail(env, { fromEmail, fromNome: addrNome(data.from), subject, corpo, to: tos[0] || null });
    if (!ticket) return json({ ok: false, erro: "falha_criar" }, 200);
    try { await dispararEvento(env, "ticket_novo", { title: "Novo ticket (e-mail)", body: `${ticket.nome || fromEmail}: ${(subject || corpo).slice(0, 70)}`, url: "/tickets.html" }); } catch {}
    return json({ ok: true, ticket: ticket.id, novo: true });
  }

  // 2) registra (dedupe por resend_id)
  const agora = new Date().toISOString();
  await rest(env, "POST", "/rest/v1/ticket_mensagens", {
    ticket_id: ticket.id, direcao: "in", de_email: fromEmail, para_email: tos[0] || null,
    corpo, resend_id: msgId, autor_nome: ticket.nome || fromEmail,
  }, { Prefer: "resolution=ignore-duplicates,return=minimal" });
  await rest(env, "PATCH", `/rest/v1/tickets?id=eq.${ticket.id}`, {
    status: "em_atendimento", ultimo_texto: corpo.slice(0, 160), ultimo_em: agora, ultimo_direcao: "in",
    nao_lidas: (ticket.nao_lidas || 0) + 1,
  }, { Prefer: "return=minimal" });

  // 3) avisa a equipe
  try { await dispararEvento(env, "ticket_novo", { title: "Nova resposta no ticket", body: `${ticket.nome || fromEmail}: ${corpo.slice(0, 80)}`, url: "/tickets.html" }); } catch {}

  return json({ ok: true, ticket: ticket.id });
}

async function buscarTicket(env, filtro) {
  const r = await rest(env, "GET", `/rest/v1/tickets?${filtro}&select=id,nome,email,nao_lidas&limit=1`);
  return Array.isArray(r) && r[0] ? r[0] : null;
}

/* cria um ticket a partir de um e-mail novo (não é resposta de ticket existente) */
async function criarTicketDeEmail(env, { fromEmail, fromNome, subject, corpo, to }) {
  const nome = fromNome || fromEmail.split("@")[0];
  const mensagem = (subject ? "Assunto: " + subject + "\n\n" : "") + (corpo || "");
  // vincula lead pelo e-mail (não sobrescreve)
  let lead_id = null;
  try { const l = await rest(env, "GET", `/rest/v1/leads?email=eq.${encodeURIComponent(fromEmail.toLowerCase())}&select=id&limit=1`); if (Array.isArray(l) && l[0]) lead_id = l[0].id; } catch {}
  if (!lead_id) {
    try {
      const agora0 = new Date().toISOString();
      const novo = await rest(env, "POST", "/rest/v1/leads", { nome, email: fromEmail.toLowerCase(), status_aquecimento: "morno", opt_in_email: false, tags: ["Ticket Site", "E-mail"], primeira_captura_em: agora0, ultima_interacao_em: agora0 }, { Prefer: "return=representation" });
      if (Array.isArray(novo) && novo[0]) lead_id = novo[0].id;
    } catch {}
  }
  const agora = new Date().toISOString();
  const criado = await rest(env, "POST", "/rest/v1/tickets", {
    nome, email: fromEmail.toLowerCase(), tema: "email", tema_label: "E-mail",
    perfil: "outro", perfil_label: "Outro", mensagem: mensagem.slice(0, 4000),
    status: "novo", lead_id, nao_lidas: 1, origem: "email",
    ultimo_texto: (subject || corpo || "").slice(0, 160), ultimo_em: agora, ultimo_direcao: "in",
  }, { Prefer: "return=representation" });
  const t = Array.isArray(criado) ? criado[0] : criado;
  if (!t || !t.id) return null;
  await rest(env, "POST", "/rest/v1/ticket_mensagens", {
    ticket_id: t.id, direcao: "in", de_email: fromEmail, para_email: to, corpo: mensagem.slice(0, 8000), autor_nome: nome,
  }, { Prefer: "return=minimal" });
  await rest(env, "POST", "/rest/v1/ticket_eventos", { ticket_id: t.id, tipo: "sistema", descricao: "Ticket criado por e-mail recebido." }, { Prefer: "return=minimal" });
  return t;
}
function addrNome(v) {
  if (!v) return ""; if (Array.isArray(v)) return addrNome(v[0]);
  if (typeof v === "object") return (v.name || "").toString();
  const s = String(v); const m = s.match(/^\s*"?([^"<]+?)"?\s*</); return m ? m[1].trim() : "";
}
async function buscarCorpoResend(env, id) {
  // endpoint oficial do Resend p/ e-mail recebido (o webhook só manda metadados)
  try {
    const r = await fetch(`https://api.resend.com/emails/receiving/${id}?html_format=cid`, { headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } });
    if (r.ok) { const d = await r.json().catch(() => ({})); const c = textoDe(d); if (c) return c; }
  } catch {}
  return "";
}
function textoDe(d) {
  if (!d) return "";
  if (d.text) return String(d.text);
  if (d.plain) return String(d.plain);
  if (d.html) return String(d.html).replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s{2,}/g, " ").trim();
  return "";
}
function limparCitacao(s) {
  // corta a parte citada ("On ... wrote:", "Em ... escreveu:", linhas com >)
  const linhas = String(s).split(/\r?\n/);
  const out = [];
  for (const l of linhas) {
    if (/^\s*>/.test(l)) break;
    if (/^\s*(Em|On)\s.+(escreveu|wrote)\s*:?\s*$/i.test(l)) break;
    if (/-{2,}\s*(Mensagem original|Original Message)/i.test(l)) break;
    out.push(l);
  }
  return out.join("\n").trim() || String(s).trim();
}
function addr(v) {
  if (!v) return "";
  if (Array.isArray(v)) return addr(v[0]);
  if (typeof v === "object") return (v.address || v.email || "").toString();
  const m = String(v).match(/<([^>]+)>/); return (m ? m[1] : String(v)).trim();
}
async function rest(env, method, path, body, extra) {
  const r = await fetch(env.SUPABASE_URL + path, {
    method, headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_KEY, "Content-Type": "application/json", ...(extra || {}) },
    body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); try { return t ? JSON.parse(t) : null; } catch { return null; }
}
function cors() { return { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST,GET,OPTIONS", "Access-Control-Allow-Headers": "content-type" }; }
function json(o, s) { return new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json", ...cors() } }); }
