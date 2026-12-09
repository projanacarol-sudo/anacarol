/**
 * GET/POST /api/wa/importar?key=WA_WEBHOOK_KEY   (gatilho MANUAL — sem botão)
 * Importa conversas/mensagens antigas da Evolution para o CRM, com mídia.
 * Roda em lotes para não estourar tempo/limite:
 *   ?max_chats=10&max_msgs=80&midia=1&offset=0
 * Reexecute aumentando offset (ou sem offset) para continuar — é idempotente
 * (não duplica, via wa_message_id).
 *
 * Vars: EVOLUTION_URL, EVOLUTION_KEY, EVOLUTION_INSTANCE, WA_WEBHOOK_KEY,
 *       SUPABASE_URL, SUPABASE_SERVICE_KEY
 */
export function onRequestOptions(){ return new Response(null,{status:204,headers:cors()}); }
export async function onRequestGet(c){ return run(c); }
export async function onRequestPost(c){ return run(c); }

async function run({ request, env }){
  const u = new URL(request.url);
  const key = u.searchParams.get("key") || "";
  if (!env.WA_WEBHOOK_KEY || key !== env.WA_WEBHOOK_KEY) return json({ ok:false, erro:"nao_autorizado" }, 401);

  const inst = env.EVOLUTION_INSTANCE;
  const maxChats = Math.min(40, Math.max(1, parseInt(u.searchParams.get("max_chats"),10) || 10));
  const maxMsgs  = Math.min(300, Math.max(1, parseInt(u.searchParams.get("max_msgs"),10) || 80));
  const offset   = Math.max(0, parseInt(u.searchParams.get("offset"),10) || 0);
  const comMidia = u.searchParams.get("midia") !== "0";
  let midiaRest  = 40;   // teto de downloads de mídia por execução

  // 1) lista de conversas
  let chats = await evoJson(env, "POST", `/chat/findChats/${enc(inst)}`, {});
  chats = Array.isArray(chats) ? chats : (chats?.chats || chats?.records || []);
  // só pessoas (ignora grupos/status)
  chats = chats.filter(c => { const j = jidDe(c); return j && !j.endsWith("@g.us") && j !== "status@broadcast"; });
  const totalChats = chats.length;
  const fatia = chats.slice(offset, offset + maxChats);

  let convs = 0, msgs = 0, midias = 0;
  for (const c of fatia) {
    try {
      const jid = jidDe(c);
      const fone = "+" + jid.replace(/@.*/, "").replace(/\D/g, "");
      const nome = c.pushName || c.name || null;
      const conv = await upsertConversa(env, inst, fone, jid, nome);
      if (!conv) continue;
      convs++;

      // mensagens dessa conversa
      let resp = await evoJson(env, "POST", `/chat/findMessages/${enc(inst)}`, { where:{ key:{ remoteJid: jid } }, limit: maxMsgs, page: 1 });
      let recs = normMsgs(resp).slice(0, maxMsgs);
      recs.sort((a,b)=> (num(a.messageTimestamp)||0) - (num(b.messageTimestamp)||0));
      if (!recs.length) continue;

      // ids já importados (evita duplicar e re-baixar mídia)
      const jaA = await rest(env, "GET", `/rest/v1/wa_mensagens?conversa_id=eq.${conv.id}&select=wa_message_id`);
      const ja = new Set((Array.isArray(jaA)?jaA:[]).map(x=>x.wa_message_id).filter(Boolean));

      const linhas = [];
      let ultTxt = null, ultEm = null, ultDir = null;
      for (const d of recs) {
        const waId = d.key?.id || null;
        if (waId && ja.has(waId)) continue;
        const fromMe = !!d.key?.fromMe;
        const { texto, tipo } = extrair(d.message || {});
        let media_url = null;
        if (comMidia && tipo !== "texto" && midiaRest > 0) {
          const url = await baixarMidia(env, inst, d, conv.id, tipo);
          if (url) { media_url = url; midias++; midiaRest--; }
        }
        const quando = d.messageTimestamp ? new Date(num(d.messageTimestamp)*1000).toISOString() : new Date().toISOString();
        linhas.push({ conversa_id: conv.id, wa_message_id: waId, direcao: fromMe?"out":"in",
          tipo, texto: texto || null, media_url, origem: fromMe?"atendente":"contato", criado_em: quando });
        ultTxt = texto || `[${tipo}]`; ultEm = quando; ultDir = fromMe?"out":"in";
      }
      if (linhas.length) {
        await rest(env, "POST", "/rest/v1/wa_mensagens", linhas, { Prefer:"resolution=ignore-duplicates,return=minimal" });
        msgs += linhas.length;
        await rest(env, "PATCH", `/rest/v1/wa_conversas?id=eq.${conv.id}`, { ultimo_texto: ultTxt, ultimo_em: ultEm, ultimo_direcao: ultDir }, { Prefer:"return=minimal" });
      }
    } catch (e) { /* segue para a próxima */ }
  }

  const prox = offset + maxChats;
  return json({ ok:true, total_conversas: totalChats, processadas: fatia.length, offset, proximo_offset: prox < totalChats ? prox : null,
    conversas: convs, mensagens: msgs, midias, acabou: prox >= totalChats });
}

/* ---------- helpers ---------- */
function jidDe(c){ return c.remoteJid || c.id || c.jid || (typeof c==="string"?c:"") || ""; }
function num(v){ const n=Number(v); return isFinite(n)?n:null; }

function extrair(m){
  if (m.conversation) return { texto:m.conversation, tipo:"texto" };
  if (m.extendedTextMessage?.text) return { texto:m.extendedTextMessage.text, tipo:"texto" };
  if (m.imageMessage) return { texto:m.imageMessage.caption||"", tipo:"imagem" };
  if (m.videoMessage) return { texto:m.videoMessage.caption||"", tipo:"video" };
  if (m.audioMessage) return { texto:"", tipo:"audio" };
  if (m.documentMessage) return { texto:m.documentMessage.fileName||"", tipo:"documento" };
  if (m.stickerMessage) return { texto:"", tipo:"figurinha" };
  return { texto:"", tipo:"outro" };
}
function normMsgs(resp){
  if (Array.isArray(resp)) return resp;
  if (Array.isArray(resp?.messages?.records)) return resp.messages.records;
  if (Array.isArray(resp?.records)) return resp.records;
  if (Array.isArray(resp?.messages)) return resp.messages;
  return [];
}

async function baixarMidia(env, inst, d, conv_id, tipo){
  try{
    const r = await evoJson(env, "POST", `/chat/getBase64FromMediaMessage/${enc(inst)}`, { message:{ key:d.key } });
    const b64 = r?.base64; if (!b64) return null;
    if (b64.length > 9000000) return null;              // ~6.5MB — pula arquivos grandes
    const mime = r?.mimetype || mimePadrao(tipo);
    const ext = (mime.split("/")[1]||"bin").split(";")[0];
    const caminho = `hist/${conv_id}/${(d.key?.id||Date.now())}.${ext}`;
    const bytes = b64ToBytes(b64);
    const up = await fetch(`${env.SUPABASE_URL}/storage/v1/object/wa-media/${caminho}`, {
      method:"POST", headers:{ apikey:env.SUPABASE_SERVICE_KEY, Authorization:"Bearer "+env.SUPABASE_SERVICE_KEY, "Content-Type":mime, "x-upsert":"true" }, body: bytes });
    if (!up.ok) return null;
    return `${env.SUPABASE_URL}/storage/v1/object/public/wa-media/${caminho}`;
  }catch(e){ return null; }
}
function mimePadrao(t){ return t==="imagem"?"image/jpeg":t==="video"?"video/mp4":t==="audio"?"audio/ogg":"application/octet-stream"; }
function b64ToBytes(b64){ const bin=atob(b64); const u=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i); return u; }

async function upsertConversa(env, inst, fone, jid, nome){
  const achou = await rest(env, "GET", `/rest/v1/wa_conversas?instancia=eq.${enc(inst)}&telefone_e164=eq.${enc(fone)}&select=id`);
  if (Array.isArray(achou) && achou[0]) return { id: achou[0].id };
  let lead_id = null;
  try { const l = await rest(env,"GET",`/rest/v1/leads?telefone_e164=eq.${enc(fone)}&select=id&limit=1`); if (Array.isArray(l)&&l[0]) lead_id=l[0].id; } catch{}
  if (!lead_id) {
    try { const dig=fone.replace(/\D/g,""); const ddd=dig.length>=4?dig.substr(2,2):null;
      const novo=await rest(env,"POST","/rest/v1/leads",{ nome:nome||null, telefone_e164:fone, ddd, status_aquecimento:"morno", opt_in_email:false, tags:["WhatsApp"], primeira_captura_em:new Date().toISOString(), ultima_interacao_em:new Date().toISOString() },{ Prefer:"return=representation" });
      if (Array.isArray(novo)&&novo[0]) lead_id=novo[0].id; } catch{}
  }
  const criada = await rest(env,"POST","/rest/v1/wa_conversas",{ instancia:inst, telefone_e164:fone, wa_jid:jid, nome, lead_id, status:"novo", nao_lidas:0 },{ Prefer:"return=representation" });
  const c = Array.isArray(criada)?criada[0]:criada; return c?{ id:c.id }:null;
}

async function evoJson(env, method, path, body){
  try{ const r=await fetch(env.EVOLUTION_URL+path,{ method, headers:{ apikey:env.EVOLUTION_KEY, "Content-Type":"application/json" }, body:body?JSON.stringify(body):undefined });
    const t=await r.text(); try{ return t?JSON.parse(t):null; }catch{ return null; } }catch(e){ return null; }
}
async function rest(env, method, path, body, extra){
  const r=await fetch(env.SUPABASE_URL+path,{ method, headers:{ apikey:env.SUPABASE_SERVICE_KEY, Authorization:"Bearer "+env.SUPABASE_SERVICE_KEY, "Content-Type":"application/json", ...(extra||{}) }, body:body?JSON.stringify(body):undefined });
  const t=await r.text(); try{ return t?JSON.parse(t):null; }catch{ return null; }
}
const enc = encodeURIComponent;
function cors(){ return { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Methods":"GET,POST,OPTIONS", "Access-Control-Allow-Headers":"content-type" }; }
function json(o,s){ return new Response(JSON.stringify(o),{ status:s||200, headers:{ "Content-Type":"application/json", ...cors() } }); }
