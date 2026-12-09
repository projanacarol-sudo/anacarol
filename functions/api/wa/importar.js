/**
 * GET/POST /api/wa/importar?key=WA_WEBHOOK_KEY   (gatilho MANUAL — sem botão)
 * Importa conversas/mensagens antigas da Evolution para o CRM, com mídia.
 * Respeita o limite de sub-requisições da Cloudflare: processa o que couber e
 * devolve "proximo_offset" com o ponto EXATO para continuar (idempotente).
 *
 *   ?max_chats=50&max_msgs=80&midia=1&offset=0
 * Reexecute sempre colocando o proximo_offset que voltou, até "acabou":true.
 *
 * Vars: EVOLUTION_URL, EVOLUTION_KEY, EVOLUTION_INSTANCE, WA_WEBHOOK_KEY,
 *       SUPABASE_URL, SUPABASE_SERVICE_KEY
 */
export function onRequestOptions(){ return new Response(null,{status:204,headers:cors()}); }
export async function onRequestGet(c){ return run(c); }
export async function onRequestPost(c){ return run(c); }

// orçamento de sub-requisições (a Cloudflare limita ~50 por invocação)
let USED = 0; const LIM = 44;
async function fx(url, opt){ USED++; return fetch(url, opt); }

async function run({ request, env }){
  USED = 0;
  const u = new URL(request.url);
  const key = u.searchParams.get("key") || "";
  if (!env.WA_WEBHOOK_KEY || key !== env.WA_WEBHOOK_KEY) return json({ ok:false, erro:"nao_autorizado" }, 401);

  const inst = env.EVOLUTION_INSTANCE;
  const maxChats = Math.min(200, Math.max(1, parseInt(u.searchParams.get("max_chats"),10) || 50));
  const maxMsgs  = Math.min(300, Math.max(1, parseInt(u.searchParams.get("max_msgs"),10) || 80));
  const offset   = Math.max(0, parseInt(u.searchParams.get("offset"),10) || 0);
  const comMidia = u.searchParams.get("midia") !== "0";

  // conversas da Evolution
  let chats = await evoJson(env, "POST", `/chat/findChats/${enc(inst)}`, {});
  chats = Array.isArray(chats) ? chats : (chats?.chats || chats?.records || []);
  chats = chats.filter(c => { const j = jidDe(c); return j && !j.endsWith("@g.us") && j !== "status@broadcast"; });
  const totalChats = chats.length;
  const fatia = chats.slice(offset, offset + maxChats);

  // pré-carrega as conversas que já existem (1 chamada) → mapa telefone→id
  const mapa = {};
  const existentes = await rest(env, "GET", `/rest/v1/wa_conversas?instancia=eq.${enc(inst)}&select=id,telefone_e164&limit=2000`);
  (Array.isArray(existentes)?existentes:[]).forEach(c => { mapa[c.telefone_e164] = c.id; });

  let done = 0, msgs = 0, midias = 0;
  for (const c of fatia) {
    if (USED > LIM - 6) break;                 // sem orçamento para mais um chat → para aqui
    try {
      const jid = jidDe(c);
      const fone = "+" + jid.replace(/@.*/, "").replace(/\D/g, "");
      const nome = c.pushName || c.name || null;
      const convId = await garantirConversa(env, inst, fone, jid, nome, mapa);
      if (!convId) { done++; continue; }

      let resp = await evoJson(env, "POST", `/chat/findMessages/${enc(inst)}`, { where:{ key:{ remoteJid: jid } }, limit: maxMsgs, page: 1 });
      let recs = normMsgs(resp).slice(0, maxMsgs);
      recs.sort((a,b)=> (num(a.messageTimestamp)||0) - (num(b.messageTimestamp)||0));

      const linhas = [];
      let ultTxt=null, ultEm=null, ultDir=null;
      for (const d of recs) {
        const waId = d.key?.id || null;
        const fromMe = !!d.key?.fromMe;
        const { texto, tipo } = extrair(d.message || {});
        let media_url = null;
        if (comMidia && tipo !== "texto" && USED < LIM - 4) {
          const url = await baixarMidia(env, inst, d, convId, tipo);
          if (url) { media_url = url; midias++; }
        }
        const quando = d.messageTimestamp ? new Date(num(d.messageTimestamp)*1000).toISOString() : new Date().toISOString();
        linhas.push({ conversa_id: convId, wa_message_id: waId, direcao: fromMe?"out":"in", tipo, texto: texto||null, media_url, origem: fromMe?"atendente":"contato", criado_em: quando });
        ultTxt = texto || `[${tipo}]`; ultEm = quando; ultDir = fromMe?"out":"in";
      }
      if (linhas.length) {
        await rest(env, "POST", "/rest/v1/wa_mensagens", linhas, { Prefer:"resolution=ignore-duplicates,return=minimal" });
        msgs += linhas.length;
        await rest(env, "PATCH", `/rest/v1/wa_conversas?id=eq.${convId}`, { ultimo_texto: ultTxt, ultimo_em: ultEm, ultimo_direcao: ultDir }, { Prefer:"return=minimal" });
      }
      done++;
    } catch (e) { break; } // erro (provável limite) → para e deixa o offset no ponto certo
  }

  const prox = offset + done;
  return json({ ok:true, total_conversas: totalChats, processadas: done, offset,
    proximo_offset: prox < totalChats ? prox : null, conversas: done, mensagens: msgs, midias,
    acabou: prox >= totalChats });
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
    const b64 = r?.base64; if (!b64 || b64.length > 9000000) return null;
    const mime = r?.mimetype || mimePadrao(tipo);
    const ext = (mime.split("/")[1]||"bin").split(";")[0];
    const caminho = `hist/${conv_id}/${(d.key?.id||Date.now())}.${ext}`;
    const up = await fx(`${env.SUPABASE_URL}/storage/v1/object/wa-media/${caminho}`, {
      method:"POST", headers:{ apikey:env.SUPABASE_SERVICE_KEY, Authorization:"Bearer "+env.SUPABASE_SERVICE_KEY, "Content-Type":mime, "x-upsert":"true" }, body: b64ToBytes(b64) });
    if (!up.ok) return null;
    return `${env.SUPABASE_URL}/storage/v1/object/public/wa-media/${caminho}`;
  }catch(e){ return null; }
}
function mimePadrao(t){ return t==="imagem"?"image/jpeg":t==="video"?"video/mp4":t==="audio"?"audio/ogg":"application/octet-stream"; }
function b64ToBytes(b64){ const bin=atob(b64); const u=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i); return u; }

async function garantirConversa(env, inst, fone, jid, nome, mapa){
  if (mapa[fone]) return mapa[fone];
  let lead_id = null;
  try { const l = await rest(env,"GET",`/rest/v1/leads?telefone_e164=eq.${enc(fone)}&select=id&limit=1`); if (Array.isArray(l)&&l[0]) lead_id=l[0].id; } catch{}
  if (!lead_id) {
    try { const dig=fone.replace(/\D/g,""); const ddd=dig.length>=4?dig.substr(2,2):null;
      const novo=await rest(env,"POST","/rest/v1/leads",{ nome:nome||null, telefone_e164:fone, ddd, status_aquecimento:"morno", opt_in_email:false, tags:["WhatsApp"], primeira_captura_em:new Date().toISOString(), ultima_interacao_em:new Date().toISOString() },{ Prefer:"return=representation" });
      if (Array.isArray(novo)&&novo[0]) lead_id=novo[0].id; } catch{}
  }
  const criada = await rest(env,"POST","/rest/v1/wa_conversas",{ instancia:inst, telefone_e164:fone, wa_jid:jid, nome, lead_id, status:"novo", nao_lidas:0 },{ Prefer:"return=representation" });
  const c = Array.isArray(criada)?criada[0]:criada; if (c){ mapa[fone]=c.id; return c.id; } return null;
}

async function evoJson(env, method, path, body){
  try{ const r=await fx(env.EVOLUTION_URL+path,{ method, headers:{ apikey:env.EVOLUTION_KEY, "Content-Type":"application/json" }, body:body?JSON.stringify(body):undefined });
    const t=await r.text(); try{ return t?JSON.parse(t):null; }catch{ return null; } }catch(e){ throw e; }
}
async function rest(env, method, path, body, extra){
  const r=await fx(env.SUPABASE_URL+path,{ method, headers:{ apikey:env.SUPABASE_SERVICE_KEY, Authorization:"Bearer "+env.SUPABASE_SERVICE_KEY, "Content-Type":"application/json", ...(extra||{}) }, body:body?JSON.stringify(body):undefined });
  const t=await r.text(); try{ return t?JSON.parse(t):null; }catch{ return null; }
}
const enc = encodeURIComponent;
function cors(){ return { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Methods":"GET,POST,OPTIONS", "Access-Control-Allow-Headers":"content-type" }; }
function json(o,s){ return new Response(JSON.stringify(o),{ status:s||200, headers:{ "Content-Type":"application/json", ...cors() } }); }
