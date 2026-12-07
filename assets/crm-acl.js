/* crm-acl.js — verificação de acesso a páginas externas do CRM.
   Usa a mesma regra do painel: dono (não cadastrado) e admin = acesso total;
   colaborador precisa de permissoes[chave].ver === true. */
window.crmAcessoPagina = async function (sb, chave) {
  try {
    const { data: { session } } = await sb.auth.getSession();
    const email = session && session.user && session.user.email;
    if (!email) return false;
    const { data } = await sb.from("colaboradores").select("nivel,permissoes").ilike("email", email).limit(1);
    const c = data && data[0];
    if (!c) return true;                 // não cadastrado como colaborador = dono
    if (c.nivel === "admin") return true; // admin = tudo
    const p = (c.permissoes || {})[chave];
    return p ? p.ver === true : false;    // sem a chave = sem acesso
  } catch (e) { return true; }            // erro de rede não derruba o acesso
};

/* Bloqueia a página mostrando um aviso, se não tiver permissão. */
window.crmBloquear = function (msg) {
  document.body.innerHTML =
    '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,Arial,sans-serif;background:#eef1f6;color:#1b2430;padding:30px;text-align:center">' +
    '<div><div style="font-size:40px">🔒</div><h2 style="margin:10px 0 6px">Acesso restrito</h2>' +
    '<p style="color:#6a7585;max-width:360px">' + (msg || "Você não tem permissão para esta tela. Fale com o administrador.") + '</p>' +
    '<a href="/painel" style="display:inline-block;margin-top:16px;background:#4f7cff;color:#fff;text-decoration:none;padding:10px 20px;border-radius:10px;font-weight:700">Voltar ao painel</a></div></div>';
};
