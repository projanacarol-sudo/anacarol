/**
 * POST /api/forms/ingest   (recebe respostas do Google Forms via Apps Script)
 * body: { secret, form, respondido_em, respostas:{ "Pergunta": "resposta", ... }, nome?, email?, whatsapp? }
 * Protegido por FORMS_SECRET (env). Grava em form_respostas (service key).
 */
import { json, cors, rest } from "../ead/_lib.js";

export function onRequestOptions(){ return new Response(null,{status:204,headers:cors()}); }

export async function onRequestPost({ request, env }){
  let b={}; try{ b=await request.json(); }catch{}
  const secret = b.secret || request.headers.get("x-forms-secret") || "";
  if(!env.FORMS_SECRET || secret !== env.FORMS_SECRET) return json({ok:false,erro:"nao_autorizado"},401);

  const dados = (b.respostas && typeof b.respostas==="object") ? b.respostas : {};
  const pick=(...keys)=>{
    for(const k of Object.keys(dados)){
      const kk=k.toLowerCase();
      if(keys.some(x=>kk.includes(x))){ const v=dados[k]; if(v!=null && String(v).trim()) return String(v).trim(); }
    }
    return null;
  };
  const nome = (b.nome && String(b.nome).trim()) || pick("nome","name");
  const emailRaw = (b.email && String(b.email).trim()) || pick("e-mail","email");
  const email = emailRaw ? emailRaw.toLowerCase() : null;
  const whatsapp = (b.whatsapp && String(b.whatsapp).trim()) || pick("whats","telefone","celular","fone","telefon");

  const row = {
    form: String(b.form||"form-google").slice(0,60),
    nome: nome||null, email, whatsapp: whatsapp||null,
    dados,
    respondido_em: b.respondido_em || new Date().toISOString(),
  };
  const r = await rest(env,"POST","/rest/v1/form_respostas", row, { Prefer:"return=minimal" });
  if(!r.ok) return json({ok:false,erro:"banco",detalhe:(r.text||"").slice(0,160)},500);
  return json({ ok:true });
}
