/**
 * /api/ead/admin  (equipe logada — Supabase Auth)
 *  GET                      -> lista alunos + progresso + certificado
 *  POST {acao:"criar", nome,email,whatsapp,senha}
 *  POST {acao:"editar", id, nome,email,whatsapp}
 *  POST {acao:"senha",  id, senha}
 *  POST {acao:"excluir",id}
 */
import { hashSenha, rest, json, cors } from "./_lib.js";
import { enviarManychat, resolverFieldId } from "./_manychat.js";
export function onRequestOptions(){ return new Response(null,{status:204,headers:cors()}); }

// config da automação (tabela, com env de reserva) — sem checar "ativo":
// aqui é envio MANUAL, então basta ter token.
async function cfgMc(env){
  let row=null;
  try{ const r=await rest(env,"GET","/rest/v1/ead_manychat_cfg?id=eq.1&select=*"); if(r.ok && r.data && r.data[0]) row=r.data[0]; }catch{}
  return {
    token:(row&&row.token)||env.MANYCHAT_TOKEN||"",
    tag:(row&&row.tag)||env.MANYCHAT_TAG||"Aluno EAD SQG",
    field_id:(row&&row.field_id)||env.MANYCHAT_FIELD_ID||"",
    campo_telefone:(row&&row.campo_fone)||env.MANYCHAT_CAMPO_FONE||"",
    flow_ns:(row&&row.flow_ns)||env.MANYCHAT_FLOW||"",
  };
}

export async function onRequestGet({ request, env }){
  if(!(await staff(env,request))) return json({ok:false,erro:"nao_autorizado"},401);
  const [al,prog,tot,cert]=await Promise.all([
    rest(env,"GET","/rest/v1/ead_alunos?select=id,nome,email,whatsapp,criado_em,ultimo_em,lead_id&order=criado_em.desc"),
    rest(env,"GET","/rest/v1/ead_progresso?select=aluno_id"),
    rest(env,"GET","/rest/v1/ead_aulas?ativo=eq.true&select=id"),
    rest(env,"GET","/rest/v1/ead_certificados?select=aluno_id,codigo"),
  ]);
  const total=(tot.data||[]).length;
  const cnt={}; (prog.data||[]).forEach(p=>cnt[p.aluno_id]=(cnt[p.aluno_id]||0)+1);
  const certs={}; (cert.data||[]).forEach(c=>certs[c.aluno_id]=c.codigo);
  const alunos=(al.data||[]).map(a=>({ ...a, concluidas:cnt[a.id]||0, total, certificado:certs[a.id]||null }));
  return json({ ok:true, total, alunos });
}

export async function onRequestPost({ request, env }){
  if(!(await staff(env,request))) return json({ok:false,erro:"nao_autorizado"},401);
  let b={}; try{ b=await request.json(); }catch{}
  const email = b.email!==undefined ? String(b.email).trim().toLowerCase() : undefined;

  if(b.acao==="criar"){
    if(!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ok:false,erro:"email_invalido"},400);
    if((b.senha||"").length<6) return json({ok:false,erro:"senha_curta"},400);
    const ex=await rest(env,"GET",`/rest/v1/ead_alunos?email=eq.${encodeURIComponent(email)}&select=id`);
    if(ex.data && ex.data[0]) return json({ok:false,erro:"ja_existe"},409);
    const lead_id=await garantirLead(env,{nome:b.nome,email,whats:b.whatsapp});
    const { salt, hash }=await hashSenha(b.senha);
    const ins=await rest(env,"POST","/rest/v1/ead_alunos",
      { nome:b.nome||null, email, whatsapp:b.whatsapp||null, senha_hash:hash, salt, lead_id },
      { Prefer:"return=representation" });
    if(!ins.ok) return json({ok:false,erro:"falha",detalhe:(ins.text||"").slice(0,160)},500);
    return json({ ok:true, aluno:ins.data && ins.data[0] });
  }
  if(b.acao==="editar"){
    if(!b.id) return json({ok:false,erro:"sem_id"},400);
    const patch={}; if(b.nome!==undefined)patch.nome=b.nome; if(b.whatsapp!==undefined)patch.whatsapp=b.whatsapp;
    if(email!==undefined){ if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ok:false,erro:"email_invalido"},400); patch.email=email; }
    const r=await rest(env,"PATCH",`/rest/v1/ead_alunos?id=eq.${b.id}`,patch,{ Prefer:"return=minimal" });
    if(!r.ok) return json({ok:false,erro:"falha",detalhe:(r.text||"").slice(0,160)},500);
    return json({ ok:true });
  }
  if(b.acao==="senha"){
    if(!b.id) return json({ok:false,erro:"sem_id"},400);
    if((b.senha||"").length<6) return json({ok:false,erro:"senha_curta"},400);
    const { salt, hash }=await hashSenha(b.senha);
    const r=await rest(env,"PATCH",`/rest/v1/ead_alunos?id=eq.${b.id}`,{ senha_hash:hash, salt },{ Prefer:"return=minimal" });
    return json({ ok:r.ok });
  }
  if(b.acao==="excluir"){
    if(!b.id) return json({ok:false,erro:"sem_id"},400);
    const r=await rest(env,"DELETE",`/rest/v1/ead_alunos?id=eq.${b.id}`,null,{ Prefer:"return=minimal" });
    return json({ ok:r.ok });
  }

  // ----- configuração da integração ManyChat (automação do EAD)
  if(b.acao==="mc_ler"){
    const r=await rest(env,"GET","/rest/v1/ead_manychat_cfg?id=eq.1&select=*");
    const c=(r.data && r.data[0]) || {};
    return json({ ok:true, cfg:{
      ativo: !!c.ativo,
      tem_token: !!c.token,
      token_mascara: c.token ? ("•••• "+String(c.token).slice(-4)) : "",
      tag: c.tag || "", campo_fone: c.campo_fone || "", field_id: c.field_id || "", flow_ns: c.flow_ns || "",
    }});
  }
  if(b.acao==="mc_salvar"){
    const patch={
      ativo: !!b.ativo,
      tag: (b.tag!==undefined?String(b.tag).trim():undefined),
      campo_fone: (b.campo_fone!==undefined?String(b.campo_fone).trim():undefined),
      field_id: (b.field_id!==undefined?String(b.field_id).trim():undefined),
      flow_ns: (b.flow_ns!==undefined?String(b.flow_ns).trim():undefined),
      atualizado_em: new Date().toISOString(),
    };
    // só grava o token quando vier um novo (campo em branco mantém o atual)
    if(b.token!==undefined && String(b.token).trim()!=="") patch.token=String(b.token).trim();
    Object.keys(patch).forEach(k=>patch[k]===undefined && delete patch[k]);
    const r=await rest(env,"PATCH","/rest/v1/ead_manychat_cfg?id=eq.1",patch,{ Prefer:"return=minimal" });
    if(!r.ok) return json({ok:false,erro:"falha",detalhe:(r.text||"").slice(0,160)},500);
    return json({ ok:true });
  }

  // ----- envio manual de alunos pra automação do ManyChat
  if(b.acao==="mc_enviar"){
    const ids = Array.isArray(b.ids) ? b.ids.filter(Boolean) : (b.id ? [b.id] : []);
    if(!ids.length) return json({ok:false,erro:"sem_ids"},400);
    const cfg = await cfgMc(env);
    if(!cfg.token) return json({ok:false,erro:"ManyChat sem token — configure a automacao primeiro"},400);
    if(!cfg.field_id) cfg.field_id = await resolverFieldId(cfg);
    const inList = ids.map(encodeURIComponent).join(",");
    const r = await rest(env,"GET",`/rest/v1/ead_alunos?id=in.(${inList})&select=id,nome,email,whatsapp`);
    const alunos = (r.data||[]);
    const detalhe = [];
    for(const a of alunos){
      if(!a.whatsapp){ detalhe.push({ id:a.id, ok:false, erro:`${a.nome||a.email}: sem WhatsApp` }); continue; }
      let rr; try{ rr = await enviarManychat({ nome:a.nome, email:a.email, telefone:a.whatsapp }, cfg); }
      catch(e){ rr = { ok:false, erro:String(e&&e.message||e) }; }
      await rest(env,"PATCH",`/rest/v1/ead_alunos?id=eq.${a.id}`,{ manychat:rr, manychat_em:new Date().toISOString() }).catch(()=>{});
      detalhe.push({ id:a.id, ok:!!rr.ok, erro: rr.ok?undefined:((a.nome||a.email)+': '+(rr.erro||rr.aviso_tag||rr.aviso_fluxo||'falhou')) });
    }
    const enviados = detalhe.filter(x=>x.ok).length;
    return json({ ok:true, total:detalhe.length, enviados, falhas:detalhe.length-enviados, detalhe });
  }

  return json({ ok:false, erro:"acao_invalida" },400);
}

async function staff(env,request){
  const token=(request.headers.get("authorization")||"").replace(/^Bearer\s+/i,"");
  if(!token) return false;
  try{ const r=await fetch(`${env.SUPABASE_URL}/auth/v1/user`,{ headers:{ apikey:env.SUPABASE_ANON_KEY, Authorization:"Bearer "+token } }); return r.ok; }
  catch{ return false; }
}
async function garantirLead(env,{nome,email,whats}){
  try{
    const f=await rest(env,"GET",`/rest/v1/leads?email_normalizado=eq.${encodeURIComponent(email)}&select=id&limit=1`);
    if(f.ok && f.data && f.data[0]) return f.data[0].id;
    let origem_id=null;
    const o=await rest(env,"GET",`/rest/v1/origens?nome=eq.${encodeURIComponent("Curso Silêncio que Grita")}&select=id&limit=1`);
    if(o.ok && o.data && o.data[0]) origem_id=o.data[0].id;
    let e164=null, ddd=null; const d=String(whats||"").replace(/\D/g,"");
    if(d.length>=10){ const dd=(d.startsWith("55")?d:("55"+d)); e164="+"+dd; ddd=dd.substr(2,2); }
    const ins=await rest(env,"POST","/rest/v1/leads",
      { nome:nome||null, email, email_normalizado:email, telefone_e164:e164, ddd,
        origem_id, opt_in_email:true, status_aquecimento:"morno",
        tags:["Aluno SQG"], primeira_captura_em:new Date().toISOString(), ultima_interacao_em:new Date().toISOString() },
      { Prefer:"return=representation,resolution=merge-duplicates" });
    return (ins.data && ins.data[0]) ? ins.data[0].id : null;
  }catch(e){ return null; }
}
