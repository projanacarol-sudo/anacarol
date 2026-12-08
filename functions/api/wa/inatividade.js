/**
 * GET/POST /api/wa/inatividade?key=WA_WEBHOOK_KEY
 * Encerra conversas paradas no meio do fluxo do bot (aceite/menu) há mais de
 * N horas: manda a mensagem de encerramento e marca como resolvido.
 * Agende isto num cron (ex.: a cada 1h).
 */
export function onRequestOptions(){ return new Response(null,{status:204,headers:cors()}); }
export async function onRequestGet(ctx){ return run(ctx); }
export async function onRequestPost(ctx){ return run(ctx); }

async function run({ request, env }){
  const key = new URL(request.url).searchParams.get("key") || "";
  if (!env.WA_WEBHOOK_KEY || key !== env.WA_WEBHOOK_KEY) return json({ ok:false, erro:"nao_autorizado" }, 401);

  const cA = await rest(env, "GET", "/rest/v1/wa_bot_cfg?id=eq.1&select=inativo_ativo,inativo_horas,inativo_msg");
  const cfg = Array.isArray(cA) ? cA[0] : null;
  if (!cfg || !cfg.inativo_ativo || !cfg.inativo_msg) return json({ ok:true, feito:0, motivo:"desligado" });

  const horas = Math.max(1, parseInt(cfg.inativo_horas,10) || 24);
  const limite = new Date(Date.now() - horas*3600*1000).toISOString();
  // conversas presas no bot (aceite/menu) sem atividade desde o limite
  const alvo = await rest(env, "GET",
    `/rest/v1/wa_conversas?bot_etapa=in.(aceite,menu)&ultimo_em=lt.${encodeURIComponent(limite)}&select=id,instancia,telefone_e164&limit=200`);
  const lista = Array.isArray(alvo) ? alvo : [];
  let feito = 0;
  for (const c of lista) {
    try {
      const numero = String(c.telefone_e164).replace(/\D/g,"");
      await fetch(`${env.EVOLUTION_URL}/message/sendText/${encodeURIComponent(c.instancia||env.EVOLUTION_INSTANCE)}`, {
        method:"POST", headers:{ apikey:env.EVOLUTION_KEY, "Content-Type":"application/json" },
        body: JSON.stringify({ number: numero, text: cfg.inativo_msg }),
      });
      await rest(env,"POST","/rest/v1/wa_mensagens",{ conversa_id:c.id, direcao:"out", tipo:"texto", texto:cfg.inativo_msg, origem:"ia" },{ Prefer:"return=minimal" });
      await rest(env,"PATCH",`/rest/v1/wa_conversas?id=eq.${c.id}`,{ status:"resolvido", bot_etapa:null, ia_ativa:false, ultimo_texto:cfg.inativo_msg, ultimo_em:new Date().toISOString(), ultimo_direcao:"out" },{ Prefer:"return=minimal" });
      feito++;
    } catch (e) {}
  }
  return json({ ok:true, feito, total:lista.length });
}

async function rest(env, method, path, body, extra){
  const r = await fetch(env.SUPABASE_URL + path, { method, headers:{ apikey:env.SUPABASE_SERVICE_KEY, Authorization:"Bearer "+env.SUPABASE_SERVICE_KEY, "Content-Type":"application/json", ...(extra||{}) }, body: body?JSON.stringify(body):undefined });
  const t = await r.text(); try{ return t?JSON.parse(t):null; }catch{ return null; }
}
function cors(){ return { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Methods":"GET,POST,OPTIONS", "Access-Control-Allow-Headers":"content-type" }; }
function json(o,s){ return new Response(JSON.stringify(o),{ status:s||200, headers:{ "Content-Type":"application/json", ...cors() } }); }
