/**
 * POST /api/public/tickets   (servidor do site → CRM, server-to-server)
 * Header: Authorization: Bearer <TICKETS_API_KEY>
 * Cria um ticket a partir do formulário do site. Idempotente por id_envio.
 *
 * Respostas: 201 criado {ok,ticket} | 200 duplicado {ok,ticket} |
 *            422 {ok:false,campos:[]} | 401 {ok:false} | 500 {ok:false}
 *
 * Vars: SUPABASE_URL, SUPABASE_SERVICE_KEY, TICKETS_API_KEY,
 *       RESEND_API_KEY, RESEND_FROM, TICKETS_INBOUND_ADDR, PUBLIC_BASE
 */
import { dispararEvento } from "../push/disparo.js";

const TEMAS = {
  palestras: "Palestras e treinamentos",
  selo: "Selo Protetora",
  parceiros: "Parceiros e voluntários",
  patrocinio: "Patrocínio e apoio",
  imprensa_outros: "Imprensa e outros",
};
const PERFIS = {
  escola: "Escola ou rede de ensino",
  empresa: "Empresa",
  profissional: "Profissional ou voluntário",
  imprensa: "Imprensa",
  outro: "Outro",
};
const TEMA_FALLBACK = "imprensa_outros";
const PERFIL_FALLBACK = "outro";

export function onRequestOptions() { return new Response(null, { status: 204, headers: cors() }); }

export async function onRequestPost({ request, env }) {
  // auth (Bearer secreto)
  const auth = request.headers.get("authorization") || "";
  const tokenRecebido = auth.replace(/^Bearer\s+/i, "").trim();
  if (!env.TICKETS_API_KEY || tokenRecebido !== env.TICKETS_API_KEY) return j({ ok: false }, 401);

  // tamanho máximo (~60 KB)
  const raw = await request.text();
  if (raw.length > 60 * 1024) return j({ ok: false, erro: "muito_grande" }, 413);
  let b = {}; try { b = JSON.parse(raw); } catch { return j({ ok: false }, 500); }

  // validação dos obrigatórios
  const faltam = [];
  const nome = str(b.nome), email = str(b.email).toLowerCase(), whatsapp = str(b.whatsapp), cidade = str(b.cidade);
  const RX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  if (!str(b.tema)) faltam.push("tema");
  if (!str(b.perfil)) faltam.push("perfil");
  if (!nome) faltam.push("nome");
  if (!whatsapp) faltam.push("whatsapp");
  if (!email || !RX.test(email)) faltam.push("email");
  if (!cidade) faltam.push("cidade");
  if (b.consentimento !== true) faltam.push("consentimento");
  if (faltam.length) return j({ ok: false, campos: faltam }, 422);

  // tema / perfil (desconhecido vai pro fallback, guardando o original)
  const temaIn = str(b.tema), perfilIn = str(b.perfil);
  const tema = TEMAS[temaIn] ? temaIn : TEMA_FALLBACK;
  const perfil = PERFIS[perfilIn] ? perfilIn : PERFIL_FALLBACK;

  try {
    // idempotência
    const idEnvio = str(b.id_envio) || null;
    if (idEnvio) {
      const ex = await rest(env, "GET", `/rest/v1/tickets?id_envio=eq.${encodeURIComponent(idEnvio)}&select=protocolo&limit=1`);
      if (Array.isArray(ex) && ex[0]) return j({ ok: true, ticket: ex[0].protocolo }, 200);
    }

    const whatsapp_num = whatsapp.replace(/\D/g, "");
    const lead_id = await vincularLead(env, { nome, email, whatsapp_num, tema_label: TEMAS[tema], perfil_label: PERFIS[perfil] });
    const agora = new Date().toISOString();

    const criado = await rest(env, "POST", "/rest/v1/tickets", {
      id_envio: idEnvio, origem: str(b.origem) || "site", pagina: str(b.pagina).slice(0, 300),
      tema, tema_label: TEMAS[tema], tema_original: TEMAS[temaIn] ? null : temaIn || null,
      perfil, perfil_label: PERFIS[perfil], perfil_original: PERFIS[perfilIn] ? null : perfilIn || null,
      nome, whatsapp, whatsapp_num, email, cidade,
      instituicao: str(b.instituicao) || null, cargo: str(b.cargo) || null,
      mensagem: str(b.mensagem).slice(0, 4000) || null,
      consentimento: true, consentimento_em: agora,
      detalhes: (b.detalhes && typeof b.detalhes === "object") ? b.detalhes : {},
      status: "novo", lead_id, nao_lidas: 1,
      ultimo_texto: str(b.mensagem).slice(0, 160) || "(sem mensagem)", ultimo_em: agora, ultimo_direcao: "in",
    }, { Prefer: "return=representation" });
    const t = Array.isArray(criado) ? criado[0] : criado;
    if (!t || !t.id) return j({ ok: false }, 500);

    await rest(env, "POST", "/rest/v1/ticket_eventos", {
      ticket_id: t.id, tipo: "sistema", descricao: "Ticket criado pelo formulário do site.",
    }, { Prefer: "return=minimal" });

    // aviso por e-mail (não bloqueia o 201)
    try { await avisarEquipe(env, t); } catch (e) {
      try { await rest(env, "POST", "/rest/v1/ticket_eventos", { ticket_id: t.id, tipo: "sistema", descricao: "Falha ao enviar o aviso por e-mail." }, { Prefer: "return=minimal" }); } catch {}
    }
    try { await dispararEvento(env, "ticket_novo", { title: "Novo ticket: " + TEMAS[tema], body: `${nome}${t.instituicao ? " — " + t.instituicao : ""}`, url: "/tickets.html" }); } catch {}

    return j({ ok: true, ticket: t.protocolo }, 201);
  } catch (e) {
    return j({ ok: false }, 500);
  }
}

async function avisarEquipe(env, t) {
  if (!env.RESEND_API_KEY) return;
  const cfgA = await rest(env, "GET", "/rest/v1/ticket_config?id=eq.1&select=email_aviso");
  const para = (Array.isArray(cfgA) && cfgA[0] && cfgA[0].email_aviso) || "silencioquegrita@gmail.com";
  const base = env.PUBLIC_BASE || "https://lp.anacarolinaoliveira.com.br";
  const assunto = `[${t.tema_label}] ${t.protocolo} - ${t.nome}${t.instituicao ? ", " + t.instituicao : ""}`;

  const linhas = [
    ["Protocolo", t.protocolo], ["Tema", t.tema_label], ["Perfil", t.perfil_label],
    ["Nome", t.nome], ["E-mail", t.email], ["WhatsApp", t.whatsapp], ["Cidade", t.cidade],
    ["Instituição", t.instituicao], ["Cargo", t.cargo], ["Mensagem", t.mensagem],
    ["Página", t.pagina],
  ].filter(([, v]) => v);
  const det = t.detalhes && Object.keys(t.detalhes).length
    ? Object.entries(t.detalhes).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v)]) : [];
  const rows = linhas.concat(det).map(([k, v]) =>
    `<tr><td style="padding:4px 10px 4px 0;color:#6e5e52;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:4px 0;color:#2b2016">${esc(v)}</td></tr>`
  ).join("");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#2b2016">
    <h2 style="color:#B45F02;margin:0 0 10px">Novo ticket pelo site</h2>
    <table style="border-collapse:collapse;font-size:14px">${rows}</table>
    <p style="margin-top:16px"><a href="${base}/tickets" style="background:#A94E07;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:bold">Abrir no CRM</a></p>
  </div>`;

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: remetente(env.RESEND_FROM), to: [para], reply_to: t.email, subject: assunto, html }),
  });
  if (!r.ok) throw new Error("resend " + r.status);
}

async function vincularLead(env, { nome, email, whatsapp_num, tema_label, perfil_label }) {
  try {
    const l = await rest(env, "GET", `/rest/v1/leads?email=eq.${encodeURIComponent(email)}&select=id&limit=1`);
    if (Array.isArray(l) && l[0]) return l[0].id;
  } catch {}
  if (whatsapp_num) {
    try {
      const l = await rest(env, "GET", `/rest/v1/leads?telefone_e164=eq.${encodeURIComponent("+" + whatsapp_num)}&select=id&limit=1`);
      if (Array.isArray(l) && l[0]) return l[0].id;
    } catch {}
  }
  try {
    const ddd = whatsapp_num && whatsapp_num.length >= 4 ? whatsapp_num.substr(2, 2) : null;
    const agora = new Date().toISOString();
    const novo = await rest(env, "POST", "/rest/v1/leads", {
      nome, email, telefone_e164: whatsapp_num ? "+" + whatsapp_num : null, ddd,
      status_aquecimento: "morno", opt_in_email: false, tags: ["Ticket Site", tema_label, perfil_label],
      primeira_captura_em: agora, ultima_interacao_em: agora,
    }, { Prefer: "return=representation" });
    if (Array.isArray(novo) && novo[0]) return novo[0].id;
  } catch {}
  return null;
}

function str(v) { return (v == null ? "" : String(v)).trim(); }
function fromEmail(raw) { const s = String(raw || "").trim(); const m = s.match(/<([^>]+)>/); return (m ? m[1] : s).trim(); }
function remetente(raw) { const e = fromEmail(raw); return e ? `Silêncio que Grita <${e}>` : String(raw || ""); }
async function rest(env, method, path, body, extra) {
  const r = await fetch(env.SUPABASE_URL + path, {
    method, headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_KEY, "Content-Type": "application/json", ...(extra || {}) },
    body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); if (!r.ok) throw new Error("sb " + r.status + " " + t.slice(0, 120)); try { return t ? JSON.parse(t) : null; } catch { return null; }
}
function esc(s){ return String(s==null?"":s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }
function cors() { return { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST,OPTIONS", "Access-Control-Allow-Headers": "content-type,authorization" }; }
function j(o, s) { return new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json", ...cors() } }); }
