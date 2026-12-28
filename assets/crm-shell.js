/* ============================================================
   CRM Ana — Shell (sidebar glass) injetada em todas as telas internas.
   Inclui:  <link rel="stylesheet" href="/assets/crm-ui.css">
            <script src="/assets/crm-shell.js" defer></script>
   As abas do Painel viram itens do menu via /painel#<aba>.
   ============================================================ */
(function () {
  var ic = {
    painel: '<path d="M3 13h8V3H3v10Zm0 8h8v-6H3v6Zm10 0h8V11h-8v10Zm0-18v6h8V3h-8Z"/>',
    users:  '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
    mail:   '<path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="m22 7-10 6L2 7"/>',
    spark:  '<path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><path d="m6 6 2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
    pages:  '<path d="M4 3h10l6 6v12a0 0 0 0 1 0 0H4a0 0 0 0 1 0 0V3Z"/><path d="M14 3v6h6"/>',
    chat:   '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10Z"/>',
    share:  '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    bell:   '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
    box:    '<path d="M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
    cap:    '<path d="M22 10 12 5 2 10l10 5 10-5Z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
    check:  '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    chart:  '<path d="M3 3v18h18"/><rect x="7" y="10" width="3" height="7"/><rect x="12" y="6" width="3" height="11"/><rect x="17" y="13" width="3" height="4"/>',
    files:  '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>',
    link:   '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5"/>',
    pulse:  '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    send:   '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z"/>',
    form:   '<path d="M9 2h6a1 1 0 0 1 1 1v1h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V3a1 1 0 0 1 1-1Z"/><path d="M9 4h6v2H9z" fill="currentColor" stroke="none"/><path d="M8 11h8M8 15h5"/>',
    gear:   '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.82 1.17V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>'
  };

  var GRUPOS = [
    { sec: '', itens: [
      { t: 'Visão geral', h: '/painel#overview', i: 'painel' }
    ]},
    { sec: 'CRM & Leads', itens: [
      { t: 'Leads',            h: '/painel#leads',    i: 'users' },
      { t: 'E-mail / Funil',   h: '/painel#email',    i: 'mail' },
      { t: 'Gerador de E-mail',h: '/painel#email-gen',i: 'spark' },
      { t: 'Disparo de e-mail',h: '/painel#disparo',  i: 'mail' },
      { t: 'Páginas',          h: '/painel#paginas',  i: 'pages' }
    ]},
    { sec: 'Atendimento', itens: [
      { t: 'Atendimento',       h: '/atendimento',          i: 'chat' },
      { t: 'Tickets',           h: '/tickets',              i: 'mail' },
      { t: 'Disparo WhatsApp',  h: '/painel#wa-massa',      i: 'send' },
      { t: 'Grupos e Redes',    h: '/painel#canais',        i: 'share' },
      { t: 'Notificações',      h: '/painel#notificacoes',  i: 'bell' }
    ]},
    { sec: 'Entregas', itens: [
      { t: 'Romaneio', h: '/romaneio', i: 'box' }
    ]},
    { sec: 'Forms', itens: [
      { t: 'Form Google', h: '/painel#forms', i: 'form' }
    ]},
    { sec: 'Curso EAD', itens: [
      { t: 'Conteúdo',        h: '/curso-admin',         i: 'cap' },
      { t: 'Alunos',          h: '/curso-alunos',        i: 'users' },
      { t: 'Automação / API', h: '/curso-alunos#config', i: 'gear' }
    ]},
    { sec: 'Gestão', itens: [
      { t: 'Acessos do site', h: '/site-analytics',     i: 'chart' },
      { t: 'Tarefas',       h: '/painel#tarefas',       i: 'check' },
      { t: 'Colaboradores', h: '/painel#colaboradores', i: 'users' },
      { t: 'Impacto',       h: '/painel#impacto',       i: 'chart' }
    ]},
    { sec: 'Sistema', itens: [
      { t: 'Materiais',         h: '/materiais-admin', i: 'files' },
      { t: 'Redirecionamentos', h: '/redirects',       i: 'link' },
      { t: 'Monitor',           h: '/monitor',         i: 'pulse' }
    ]}
  ];

  function normPath(p) {
    p = (p || '').replace(/\/+$/, '').replace(/\.html$/, '');
    return p === '' ? '/painel' : p;
  }
  function parse(h) {
    var i = h.indexOf('#');
    return { path: normPath(i < 0 ? h : h.slice(0, i)), hash: i < 0 ? '' : h.slice(i + 1) };
  }
  function isActive(h) {
    var it = parse(h), curPath = normPath(location.pathname);
    if (it.path !== curPath) return false;
    var curHash = (location.hash || '').replace('#', '');
    if (it.path === '/painel') return (it.hash || 'overview') === (curHash || 'overview');
    if (it.hash) return it.hash === curHash;   // item com âncora (ex.: #config)
    return !curHash;                            // item base da página
  }

  function svg(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (ic[name] || '') + '</svg>';
  }

  var html = '<div class="brand"><span class="dot">A</span><span>CRM Ana<small>Silêncio que Grita</small></span></div>';
  GRUPOS.forEach(function (g) {
    if (g.sec) html += '<div class="sec">' + g.sec + '</div>';
    g.itens.forEach(function (it) {
      html += '<a class="item" data-h="' + it.h + '" href="' + it.h + '">' + svg(it.i) + '<span>' + it.t + '</span></a>';
    });
  });
  html += '<div class="spacer"></div><div class="foot">Ana Carolina Oliveira · CRM</div>';

  var nav = document.createElement('nav');
  nav.className = 'crm-nav';
  nav.innerHTML = html;

  function marcarAtivo() {
    nav.querySelectorAll('a.item').forEach(function (a) {
      a.classList.toggle('active', isActive(a.getAttribute('data-h')));
    });
  }

  var ov = document.createElement('div'); ov.className = 'crm-ov';
  var burger = document.createElement('button');
  burger.className = 'crm-burger'; burger.setAttribute('aria-label', 'Menu');
  burger.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M3 12h18M3 18h18"/></svg>';

  // esconde o menu quando a tela de login está visível (ainda não logado)
  function naLogin() {
    var lg = document.getElementById('login');
    if (!lg) return false;
    try { return lg.offsetParent !== null && getComputedStyle(lg).display !== 'none'; } catch (e) { return false; }
  }
  function syncNav() {
    var esconder = naLogin();
    nav.style.display = esconder ? 'none' : '';
    ov.style.display = esconder ? 'none' : '';
    burger.style.display = esconder ? 'none' : '';
    document.body.classList.toggle('crm-has-nav', !esconder);
    if (esconder) document.body.classList.remove('crm-nav-open');
  }

  function mount() {
    document.body.appendChild(nav);
    document.body.appendChild(ov);
    document.body.appendChild(burger);
    document.body.classList.add('crm-has-nav');
    marcarAtivo();
    burger.addEventListener('click', function () { document.body.classList.toggle('crm-nav-open'); });
    ov.addEventListener('click', function () { document.body.classList.remove('crm-nav-open'); });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) document.body.classList.remove('crm-nav-open'); });
    window.addEventListener('hashchange', marcarAtivo);
    syncNav();
    setInterval(syncNav, 600);  // some/mostra o menu conforme entra/sai do login
  }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
