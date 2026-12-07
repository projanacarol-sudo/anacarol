/**
 * /api/wa/instancia   (atendente/admin logado)
 * Gerencia a instância da Evolution usada no atendimento.
 *   GET  ?acao=status   -> estado da conexão
 *   GET  ?acao=qr       -> QR code (base64) para conectar o número
 *   POST {acao:"criar"} -> cria a instância e aponta o webhook de volta pro CRM
 *   POST {acao:"logout"}-> desconecta o número
 *
 * Vars: EVOLUTION_URL, EVOLUTION_KEY, EVOLUTION_INSTANCE, WA_WEBHOOK_KEY,
 *       SUPABASE_URL, SUPABASE_ANON_KEY  (+ origem do CRM para o webhook)
 */
export function onRequestOptions() { return new Response(null, { status: 204, headers: cors() }); }

export async function onRequestGet({ request, env }) {
  if (!(await autorizado(env, request))) return json({ ok: false, erro: "nao_autorizado" }, 401);
  const acao = new URL(request.url).searchParams.get("acao") || "status";
  const inst = env.EVOLUTION_INSTANCE;
  try {
    if (acao === "qr") {
      const r = await evo(env, "GET", `/instance/connect/${enc(inst)}`);
      return json({ ok: true, base64: r.json?.base64 || null, code: r.json?.code || r.json?.pairingCode || null });
    }
    const r = await evo(env, "GET", `/instance/connectionState/${enc(inst)}`);
    return json({ ok: true, estado: r.json?.instance?.state || r.json?.state || "desconhecido" });
  } catch (e) { return json({ ok: false, erro: String(e).slice(0, 160) }, 502); }
}

export async function onRequestPost({ request, env }) {
  if (!(await autorizado(env, request))) return json({ ok: false, erro: "nao_autorizado" }, 401);
  let b = {}; try { b = await request.json(); } catch {}
  const inst = env.EVOLUTION_INSTANCE;
  const origem = new URL(request.url).origin;
  const webhookUrl = `${origem}/api/wa/webhook?key=${encodeURIComponent(env.WA_WEBHOOK_KEY || "")}`;
  try {
    if (b.acao === "logout") {
      const r = await evo(env, "DELETE", `/instance/logout/${enc(inst)}`);
      return json({ ok: r.ok });
    }
    if (b.acao === "webhook") {
      // (re)configura o webhook de uma instância já existente
      const w = await setWebhook(env, inst, webhookUrl);
      return json({ ok: w.ok, webhook: webhookUrl, detalhe: w.ok ? undefined : (w.text || "").slice(0, 160) });
    }
    if (b.acao === "criar") {
      // cria a instância (Baileys = QR Code) já configurando o webhook na criação
      const criar = await evo(env, "POST", "/instance/create", {
        instanceName: inst, qrcode: true, integration: "WHATSAPP-BAILEYS",
        // ligações: o WhatsApp não deixa o sistema atender/ligar; aqui a gente
        // REJEITA automaticamente e manda um aviso por mensagem.
        reject_call: true,
        msgCall: "Este canal do Silêncio que Grita é só por mensagens 💛. Em caso de risco imediato, ligue 190.",
        groupsIgnore: true,   // ignora mensagens de grupo
        webhookUrl, webhookByEvents: false, webhookBase64: false,
        webhookEvents: ["MESSAGES_UPSERT", "CONNECTION_UPDATE"],
      });
      // reforça via /webhook/set (cobre versões que ignoram o webhook na criação)
      await setWebhook(env, inst, webhookUrl);
      const base64 = criar.json?.qrcode?.base64 || criar.json?.base64 || null;
      return json({ ok: true, base64, criado: criar.ok, webhook: webhookUrl });
    }
    return json({ ok: false, erro: "acao_invalida" }, 400);
  } catch (e) { return json({ ok: false, erro: String(e).slice(0, 180) }, 502); }
}

/* Configura o webhook tentando o formato novo (plano, v2) e, se falhar,
   o formato antigo (aninhado em "webhook"). */
async function setWebhook(env, inst, url) {
  const base = { enabled: true, url, webhookByEvents: false, webhookBase64: false,
    events: ["MESSAGES_UPSERT", "CONNECTION_UPDATE"] };
  let r = await evo(env, "POST", `/webhook/set/${enc(inst)}`, base);
  if (!r.ok) r = await evo(env, "POST", `/webhook/set/${enc(inst)}`, { webhook: base });
  return r;
}

async function evo(env, method, path, body) {
  const r = await fetch(env.EVOLUTION_URL + path, {
    method, headers: { apikey: env.EVOLUTION_KEY, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch {}
  return { ok: r.ok, status: r.status, json: j, text: t };
}
async function autorizado(env, request) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  try { const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: "Bearer " + token } }); return r.ok; }
  catch { return false; }
}
const enc = encodeURIComponent;
function cors() { return { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS", "Access-Control-Allow-Headers": "content-type,authorization" }; }
function json(o, s) { return new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json", ...cors() } }); }
