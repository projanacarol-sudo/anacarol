/**
 * POST /api/wa/webhook?key=SEGREDO   (receptor dos eventos da Evolution API)
 * Recebe principalmente "messages.upsert" e grava a conversa + mensagem no
 * Supabase, criando/atualizando a conversa e tentando vincular um lead.
 * Responde rápido (a Evolution só precisa do 200).
 *
 * Vars Cloudflare: SUPABASE_URL, SUPABASE_SERVICE_KEY, WA_WEBHOOK_KEY
 * Configure o webhook na Evolution apontando para esta URL com ?key=WA_WEBHOOK_KEY
 */
export function onRequestOptions() {
  return new Response(null, { status: 204, headers: cors() });
}
export function onRequestGet({ request, env }) {
  const key = new URL(request.url).searchParams.get("key") || "";
  if (env.WA_WEBHOOK_KEY && key !== env.WA_WEBHOOK_KEY) return json({ ok: false }, 401);
  return json({ ok: true, pronto: true });
}

export async function onRequestPost({ request, env }) {
  const key = new URL(request.url).searchParams.get("key") || "";
  if (!env.WA_WEBHOOK_KEY || key !== env.WA_WEBHOOK_KEY) return json({ ok: false, erro: "nao_autorizado" }, 401);

  let body = {};
  try { body = await request.json(); } catch { return json({ ok: true, ignorado: "corpo" }); }

  const evento = (body.event || body.type || "").toString().toLowerCase();
  const instancia = body.instance || body.instanceName || env.EVOLUTION_INSTANCE || "default";

  // só tratamos mensagens novas nesta fase
  if (!evento.includes("messages.upsert") && !evento.includes("messages_upsert") && !evento.includes("send.message")) {
    return json({ ok: true, ignorado: evento || "sem_evento" });
  }

  // data pode vir como objeto único ou array
  const itens = Array.isArray(body.data) ? body.data : [body.data].filter(Boolean);
  let gravadas = 0;
  for (const d of itens) {
    try { if (await gravarMensagem(env, instancia, d)) gravadas++; } catch (e) { /* segue */ }
  }
  return json({ ok: true, gravadas });
}

async function gravarMensagem(env, instancia, d) {
  if (!d || !d.key) return false;
  const jid = d.key.remoteJid || "";
  if (!jid || jid.endsWith("@g.us") || jid === "status@broadcast") return false; // ignora grupos/status
  const fromMe = !!d.key.fromMe;
  const waId = d.key.id || null;
  const nome = d.pushName || null;
  const fone = "+" + jid.replace(/@.*/, "").replace(/\D/g, "");

  const { texto, tipo, media } = extrair(d.message || {});
  if (!texto && tipo === "texto") return false; // nada útil

  // 1) upsert da conversa (por instancia+telefone)
  const conv = await upsertConversa(env, { instancia, fone, jid, nome, fromMe, ultimo: texto || `[${tipo}]` });
  if (!conv) return false;

  // 2) grava a mensagem (dedupe por wa_message_id)
  await rest(env, "POST", "/rest/v1/wa_mensagens", {
    conversa_id: conv.id,
    wa_message_id: waId,
    direcao: fromMe ? "out" : "in",
    tipo, texto: texto || null, media_url: media || null,
    origem: fromMe ? "atendente" : "contato",
  }, { Prefer: "resolution=ignore-duplicates,return=minimal" });

  // 3) resposta automática (só para mensagens recebidas do contato)
  if (!fromMe) {
    if (tipo === "imagem" || tipo === "video" || tipo === "figurinha") {
      // imagem/vídeo: NÃO abre nem guarda — manda o aviso de proteção (R3)
      try { await avisoImagem(env, instancia, conv.id, fone); } catch (e) {}
    } else {
      try { await botFlow(env, instancia, conv.id, texto || "", conv.nova); } catch (e) {}
    }
  }
  return true;
}

async function avisoImagem(env, instancia, conv_id, fone) {
  const c = await rest(env, "GET", "/rest/v1/wa_bot_cfg?id=eq.1&select=aviso_imagem_ativo,aviso_imagem");
  const cfg = Array.isArray(c) ? c[0] : null;
  if (!cfg || cfg.aviso_imagem_ativo === false || !cfg.aviso_imagem) return;
  // se já há atendente humano na conversa, não manda aviso automático
  const st = await rest(env, "GET", `/rest/v1/wa_conversas?id=eq.${conv_id}&select=status`);
  const s = Array.isArray(st) ? st[0] : null;
  if (s && s.status === "em_atendimento") return;
  await botResponder(env, instancia, conv_id, fone, cfg.aviso_imagem);
}

/* ===================== CHATBOT RECEPTIVO ===================== */
async function botResponder(env, instancia, conv_id, fone, texto) {
  const numero = String(fone).replace(/\D/g, "");
  let waId = null;
  try {
    const r = await fetch(`${env.EVOLUTION_URL}/message/sendText/${encodeURIComponent(instancia)}`, {
      method: "POST", headers: { apikey: env.EVOLUTION_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ number: numero, text: texto }),
    });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    waId = j?.key?.id || null;
  } catch (e) {}
  await rest(env, "POST", "/rest/v1/wa_mensagens", {
    conversa_id: conv_id, wa_message_id: waId, direcao: "out", tipo: "texto", texto, origem: "ia",
  }, { Prefer: "return=minimal" });
  await rest(env, "PATCH", `/rest/v1/wa_conversas?id=eq.${conv_id}`, {
    ultimo_texto: texto, ultimo_em: new Date().toISOString(), ultimo_direcao: "out",
  }, { Prefer: "return=minimal" });
}

async function botFlow(env, instancia, conv_id, textoIn, nova) {
  // config do bot
  const cfgA = await rest(env, "GET", "/rest/v1/wa_bot_cfg?id=eq.1&select=*");
  const cfg = Array.isArray(cfgA) ? cfgA[0] : null;
  if (!cfg || !cfg.ativo) return;

  const cA = await rest(env, "GET", `/rest/v1/wa_conversas?id=eq.${conv_id}&select=bot_etapa,status,atendente_id,telefone_e164`);
  const conv = Array.isArray(cA) ? cA[0] : null;
  if (!conv) return;
  const fone = conv.telefone_e164;
  const etapa = conv.bot_etapa;
  const t = String(textoIn || "").trim();

  // ATRIBUÍDA / em atendimento: humano no comando → bot desligado para esta pessoa
  if (conv.status === "em_atendimento") return;

  // RESOLVIDA: o bot religa — a próxima mensagem recomeça o atendimento do zero
  if (conv.status === "resolvido") {
    await botResponder(env, instancia, conv_id, fone, cfg.boas_vindas || "Olá! Digite 1 para continuar.");
    await rest(env, "PATCH", `/rest/v1/wa_conversas?id=eq.${conv_id}`, { bot_etapa: "aceite", status: "ia", ia_ativa: true, atendente_id: null }, { Prefer: "return=minimal" });
    return;
  }

  // em fila / fora do bot (sem etapa): não responde
  if (!nova && !etapa) return;

  // início: boas-vindas + aceite
  if (nova && !etapa) {
    await botResponder(env, instancia, conv_id, fone, cfg.boas_vindas || "Olá! Digite 1 para continuar.");
    await rest(env, "PATCH", `/rest/v1/wa_conversas?id=eq.${conv_id}`, { bot_etapa: "aceite", status: "ia", ia_ativa: true }, { Prefer: "return=minimal" });
    return;
  }

  if (etapa === "aceite") {
    if (t === "1" || /concordo|aceito|li e concordo/i.test(t)) {
      await botResponder(env, instancia, conv_id, fone, cfg.menu_cabecalho || "Digite o número da opção.");
      await rest(env, "PATCH", `/rest/v1/wa_conversas?id=eq.${conv_id}`, { bot_etapa: "menu" }, { Prefer: "return=minimal" });
    } else {
      await botResponder(env, instancia, conv_id, fone, "Para continuar, digite *1* (Li e concordo).");
    }
    return;
  }

  if (etapa === "menu") {
    const m = t.match(/[1-9]/); const n = m ? parseInt(m[0], 10) : null;
    const opcoes = await rest(env, "GET", "/rest/v1/wa_bot_opcoes?ativo=eq.true&select=numero,tipo,departamento_id,responsavel_id,responsavel_nome,mensagem");
    const opt = (Array.isArray(opcoes) ? opcoes : []).find(o => o.numero === n);
    if (!opt) {
      await botResponder(env, instancia, conv_id, fone, (cfg.invalida || "Não entendi.") + "\n\n" + (cfg.menu_cabecalho || ""));
      return;
    }
    if (opt.mensagem) await botResponder(env, instancia, conv_id, fone, opt.mensagem);
    if (opt.tipo === "humano") {
      await rest(env, "PATCH", `/rest/v1/wa_conversas?id=eq.${conv_id}`, {
        departamento_id: opt.departamento_id || null,
        atendente_id: opt.responsavel_id || null,
        status: opt.responsavel_id ? "em_atendimento" : "novo",
        bot_etapa: null, ia_ativa: false,
      }, { Prefer: "return=minimal" });
    }
    // 'info' mantém etapa 'menu' para a pessoa poder escolher de novo
    return;
  }
}

function extrair(m) {
  if (m.conversation) return { texto: m.conversation, tipo: "texto", media: null };
  if (m.extendedTextMessage?.text) return { texto: m.extendedTextMessage.text, tipo: "texto", media: null };
  if (m.imageMessage) return { texto: m.imageMessage.caption || "", tipo: "imagem", media: null };
  if (m.videoMessage) return { texto: m.videoMessage.caption || "", tipo: "video", media: null };
  if (m.audioMessage) return { texto: "", tipo: "audio", media: null };
  if (m.documentMessage) return { texto: m.documentMessage.fileName || "", tipo: "documento", media: null };
  if (m.stickerMessage) return { texto: "", tipo: "figurinha", media: null };
  return { texto: "", tipo: "outro", media: null };
}

async function upsertConversa(env, { instancia, fone, jid, nome, fromMe, ultimo }) {
  // procura existente
  const achou = await rest(env, "GET",
    `/rest/v1/wa_conversas?instancia=eq.${encodeURIComponent(instancia)}&telefone_e164=eq.${encodeURIComponent(fone)}&select=id,nao_lidas`);
  const agora = new Date().toISOString();
  if (Array.isArray(achou) && achou[0]) {
    const patch = { ultimo_texto: ultimo, ultimo_em: agora, wa_jid: jid, ultimo_direcao: fromMe ? "out" : "in" };
    if (nome) patch.nome = nome;
    if (!fromMe) patch.nao_lidas = (achou[0].nao_lidas || 0) + 1;
    await rest(env, "PATCH", `/rest/v1/wa_conversas?id=eq.${achou[0].id}`, patch, { Prefer: "return=minimal" });
    return { id: achou[0].id, nova: false };
  }
  // cria nova (vincula lead pelo telefone; se não existir, CRIA o lead)
  let lead_id = null;
  try {
    const l = await rest(env, "GET", `/rest/v1/leads?telefone_e164=eq.${encodeURIComponent(fone)}&select=id&limit=1`);
    if (Array.isArray(l) && l[0]) lead_id = l[0].id;
  } catch {}
  if (!lead_id) {
    try {
      const dig = fone.replace(/\D/g, "");               // 55DDXXXXXXXXX
      const ddd = dig.length >= 4 ? dig.substr(2, 2) : null;
      const novo = await rest(env, "POST", "/rest/v1/leads", {
        nome: nome || null, telefone_e164: fone, ddd,
        status_aquecimento: "morno", opt_in_email: false,
        tags: ["WhatsApp"],
        primeira_captura_em: agora, ultima_interacao_em: agora,
      }, { Prefer: "return=representation" });
      if (Array.isArray(novo) && novo[0]) lead_id = novo[0].id;
    } catch {}
  }
  const criada = await rest(env, "POST", "/rest/v1/wa_conversas", {
    instancia, telefone_e164: fone, wa_jid: jid, nome, lead_id,
    status: "novo", nao_lidas: fromMe ? 0 : 1, ultimo_texto: ultimo, ultimo_em: agora,
    ultimo_direcao: fromMe ? "out" : "in",
  }, { Prefer: "return=representation" });
  const c = Array.isArray(criada) ? criada[0] : criada;
  return c ? { id: c.id, nova: true } : null;
}

/* ---- helpers Supabase REST (service key) ---- */
async function rest(env, method, path, body, extraHeaders) {
  const r = await fetch(env.SUPABASE_URL + path, {
    method,
    headers: {
      apikey: env.SUPABASE_SERVICE_KEY,
      Authorization: "Bearer " + env.SUPABASE_SERVICE_KEY,
      "Content-Type": "application/json",
      ...(extraHeaders || {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await r.text();
  try { return txt ? JSON.parse(txt) : null; } catch { return null; }
}
function cors() {
  return { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST,GET,OPTIONS", "Access-Control-Allow-Headers": "content-type" };
}
function json(o, s) { return new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json", ...cors() } }); }
