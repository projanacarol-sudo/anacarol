/**
 * POST /api/forms/enviar  (público) — recebe respostas de um form NATIVO do CRM.
 * body: { slug, respostas:{ "Campo": "valor", ... }, _hp? }
 */
import { json, cors, rest } from "../ead/_lib.js";
export function onRequestOptions(){ return new Response(null,{status:204,headers:cors()}); }

export async function onRequestPost({ request, env }){
  let b={}; try{ b=await request.json(); }catch{}
  if(b._hp) return json({ ok:true });               // honeypot anti-bot
  const slug=String(b.slug||"").trim();
  if(!slug) return json({ok:false,erro:"sem_slug"},400);

  const fr=await rest(env,"GET",`/rest/v1/forms?slug=eq.${encodeURIComponent(slug)}&select=ativo,externo&limit=1`);
  const f=fr.data && fr.data[0];
  if(!f || !f.ativo || f.externo) return json({ok:false,erro:"form_indisponivel"},404);

  const dados=(b.respostas && typeof b.respostas==="object") ? b.respostas : {};
  const pick=(...keys)=>{ for(const k of Object.keys(dados)){ const kk=k.toLowerCase(); if(keys.some(x=>kk.includes(x))){ const v=dados[k]; if(v!=null && String(v).trim()) return String(v).trim(); } } return null; };
  const nome=pick("nome","name");
  const emailRaw=pick("e-mail","email"); const email=emailRaw?emailRaw.toLowerCase():null;
  const whatsapp=pick("whats","telefone","celular","fone","telefon");

  const r=await rest(env,"POST","/rest/v1/form_respostas",
    { form:slug, nome:nome||null, email, whatsapp:whatsapp||null, dados, respondido_em:new Date().toISOString() },
    { Prefer:"return=minimal" });
  if(!r.ok) return json({ok:false,erro:"banco",detalhe:(r.text||"").slice(0,160)},500);
  return json({ ok:true });
}
