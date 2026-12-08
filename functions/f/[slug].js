/**
 * GET /f/:slug  — página pública de um formulário nativo do CRM.
 * Lê a definição no banco (service key) e renderiza o form; o envio vai
 * para /api/forms/enviar.
 */
export async function onRequestGet({ params, env }) {
  const slug = params.slug || "";
  let form = null;
  try {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/forms?slug=eq.${encodeURIComponent(slug)}&select=slug,titulo,descricao,campos,cor,ativo,externo&limit=1`, {
      headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_KEY },
    });
    const j = await r.json(); form = Array.isArray(j) ? j[0] : null;
  } catch (e) {}

  if (!form || !form.ativo || form.externo) {
    return html(`<div style="max-width:520px;margin:60px auto;text-align:center;font-family:system-ui,Arial,sans-serif;color:#555"><h2>Formulário indisponível</h2><p>Este formulário não existe ou foi desativado.</p></div>`, 404);
  }

  const cor = form.cor || "#4f7cff";
  const campos = Array.isArray(form.campos) ? form.campos : [];
  const campoHtml = campos.map((c, i) => {
    const req = c.obrigatorio ? "required" : "";
    const lbl = esc(c.label || ("Campo " + (i + 1)));
    const nome = "f_" + i; // name interno; a label vira a chave no envio
    const marca = c.obrigatorio ? ' <span style="color:#c0392b">*</span>' : "";
    let input = "";
    if (c.tipo === "textarea") input = `<textarea name="${nome}" ${req} rows="4"></textarea>`;
    else if (c.tipo === "select") input = `<select name="${nome}" ${req}><option value="">Selecione…</option>${(c.opcoes||[]).map(o=>`<option>${esc(o)}</option>`).join("")}</select>`;
    else if (c.tipo === "radio") input = `<div class="ops">${(c.opcoes||[]).map((o,k)=>`<label class="op"><input type="radio" name="${nome}" value="${esc(o)}" ${k===0&&c.obrigatorio?"required":""}> ${esc(o)}</label>`).join("")}</div>`;
    else { const t = c.tipo === "email" ? "email" : (c.tipo === "telefone" ? "tel" : "text"); input = `<input type="${t}" name="${nome}" ${req}>`; }
    return `<div class="campo" data-label="${lbl}"><label>${lbl}${marca}</label>${input}</div>`;
  }).join("");

  const page = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(form.titulo)}</title>
<style>
  :root{--cor:${cor}}
  *{box-sizing:border-box} body{margin:0;background:#eef1f6;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1b2430}
  .wrap{max-width:600px;margin:0 auto;padding:24px 14px 60px}
  .card{background:#fff;border-radius:16px;box-shadow:0 10px 30px rgba(22,34,60,.1);overflow:hidden}
  .top{background:var(--cor);color:#fff;padding:24px 26px} .top h1{margin:0;font-size:22px} .top p{margin:8px 0 0;opacity:.92;font-size:14px;line-height:1.4}
  form{padding:22px 26px}
  .campo{margin-bottom:16px} label{display:block;font-size:13px;font-weight:700;margin-bottom:6px;color:#333}
  input,select,textarea{width:100%;padding:11px 12px;border:1px solid #cfd6e0;border-radius:10px;font-size:15px;font-family:inherit}
  input:focus,select:focus,textarea:focus{outline:2px solid var(--cor);border-color:transparent}
  .ops{display:flex;flex-direction:column;gap:6px} .op{font-weight:400;display:flex;gap:8px;align-items:center;font-size:15px} .op input{width:auto}
  .hp{position:absolute;left:-9999px}
  button{width:100%;margin-top:6px;padding:14px;border:0;border-radius:10px;background:var(--cor);color:#fff;font-weight:800;font-size:16px;cursor:pointer}
  .ok{text-align:center;padding:40px 26px} .ok .ic{font-size:44px}
  .msg{font-size:13px;color:#c0392b;min-height:16px;margin-top:6px}
</style></head><body>
<div class="wrap"><div class="card">
  <div class="top"><h1>${esc(form.titulo)}</h1>${form.descricao?`<p>${esc(form.descricao)}</p>`:""}</div>
  <form id="frm" autocomplete="on">
    ${campoHtml}
    <input type="text" name="_hp" class="hp" tabindex="-1" autocomplete="off">
    <div class="msg" id="msg"></div>
    <button type="submit" id="btn">Enviar</button>
  </form>
</div></div>
<script>
const SLUG=${JSON.stringify(form.slug)};
const frm=document.getElementById('frm');
frm.addEventListener('submit', async e=>{
  e.preventDefault(); const btn=document.getElementById('btn'), msg=document.getElementById('msg');
  if(frm._hp.value){ return; }
  const respostas={};
  frm.querySelectorAll('.campo').forEach(c=>{
    const label=c.getAttribute('data-label');
    const el=c.querySelector('input,select,textarea');
    if(c.querySelector('.ops')){ const r=c.querySelector('input:checked'); respostas[label]=r?r.value:''; }
    else respostas[label]=el?el.value:'';
  });
  btn.disabled=true; msg.textContent='';
  try{
    const r=await fetch('/api/forms/enviar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({slug:SLUG,respostas})});
    const j=await r.json();
    if(j.ok){ document.querySelector('.card').innerHTML='<div class="ok"><div class="ic">✅</div><h2>Recebido!</h2><p>Obrigado por responder.</p></div>'; }
    else { msg.textContent='Não foi possível enviar. Tente de novo.'; btn.disabled=false; }
  }catch(err){ msg.textContent='Erro de conexão.'; btn.disabled=false; }
});
</script></body></html>`;
  return html(page, 200);
}

function esc(s){ return String(s==null?"":s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }
function html(body, status){ return new Response(body, { status: status||200, headers: { "Content-Type": "text/html; charset=utf-8" } }); }
