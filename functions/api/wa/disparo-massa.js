/**
 * POST /api/wa/disparo-massa  (equipe logada)
 * Dispara leads segmentados para a automação do ManyChat (API oficial do
 * WhatsApp). Mesmo esquema do curso: cria/encontra o contato e aplica a
 * TAG informada, que inicia o fluxo no ManyChat.
 *
 * body: { incluir:[tags], excluir:[tags], tag, offset=0, limit=50 }
 * resp: { ok, recebidos, enviados, falhas, proximo_offset, acabou, detalhe }
 */
import { enviarManychat, resolverFieldId } from "../ead/_manychat.js";
import { rest, json, cors } from "../ead/_lib.js";

export function onRequestOptions(){ return new Response(null,{status:204,headers:cors()}); }

async function staff(env, request){
  const t=(request.headers.get("authorization")||"").replace(/^Bearer\s+/i,"");
  if(!t) return false;
  try{ const r=await fetch(`${env.SUPABASE_URL}/auth/v1/user`,{ headers:{ apikey:env.SUPABASE_ANON_KEY, Authorization:"Bearer "+t } }); return r.ok; }
  catch{ return false; }
}

// token/campos vêm da config da automação (mesma conta do curso)
async function cfgMc(env){
  let row=null;
  try{ const r=await rest(env,"GET","/rest/v1/ead_manychat_cfg?id=eq.1&select=*"); if(r.ok && r.data && r.data[0]) row=r.data[0]; }catch{}
  return {
    token:(row&&row.token)||env.MANYCHAT_TOKEN||"",
    field_id:(row&&row.field_id)||env.MANYCHAT_FIELD_ID||"",
    campo_telefone:(row&&row.campo_fone)||env.MANYCHAT_CAMPO_FONE||"",
  };
}

const arr = v => Array.isArray(v) ? v.filter(Boolean).map(String) : [];
// literal de array do Postgres: {"tag a","tag b"}
const pgArr = a => "{" + a.map(x => '"' + x.replace(/\\/g,"").replace(/"/g,"") + '"').join(",") + "}";

export async function onRequestPost({ request, env }){
  if(!(await staff(env,request))) return json({ok:false,erro:"nao_autorizado"},401);
  let b={}; try{ b=await request.json(); }catch{}
  const incluir=arr(b.incluir), excluir=arr(b.excluir);
  const tag=String(b.tag||"").trim();
  const offset=Math.max(0, parseInt(b.offset,10)||0);
  const limit=Math.min(200, Math.max(1, parseInt(b.limit,10)||50));
  if(!tag) return json({ok:false,erro:"informe a tag de disparo"},400);

  const cfg=await cfgMc(env);
  if(!cfg.token) return json({ok:false,erro:"ManyChat sem token — configure a automacao (Curso EAD) primeiro"},400);
  if(!cfg.field_id) cfg.field_id = await resolverFieldId(cfg);  // acha o Field ID pelo nome

  // leads com telefone, filtrando por tags (inclui/exclui)
  let path=`/rest/v1/leads?select=id,nome,telefone_e164&telefone_e164=not.is.null`;
  if(incluir.length) path+=`&tags=ov.${encodeURIComponent(pgArr(incluir))}`;
  if(excluir.length) path+=`&tags=not.ov.${encodeURIComponent(pgArr(excluir))}`;
  path+=`&order=id&limit=${limit}&offset=${offset}`;

  const r=await rest(env,"GET",path);
  if(!r.ok) return json({ok:false,erro:"falha ao ler leads",detalhe:(r.text||"").slice(0,160)},500);
  const leads=r.data||[];

  const detalhe=[];
  for(const l of leads){
    if(!l.telefone_e164){ detalhe.push({id:l.id, ok:false, erro:"sem telefone"}); continue; }
    let rr; try{ rr=await enviarManychat({ nome:l.nome, telefone:l.telefone_e164 }, { ...cfg, tag }); }
    catch(e){ rr={ ok:false, erro:String(e&&e.message||e) }; }
    detalhe.push({ id:l.id, ok:!!rr.ok, erro: rr.ok?undefined:(rr.erro||rr.aviso_tag||rr.aviso_fluxo||"falhou") });
  }
  const enviados=detalhe.filter(x=>x.ok).length;
  return json({ ok:true, recebidos:leads.length, enviados, falhas:leads.length-enviados, proximo_offset:offset+limit, acabou:leads.length<limit, detalhe });
}
