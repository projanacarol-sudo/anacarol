/* ============================================================
   CRM Ana — Shell (sidebar glass) injetada em todas as telas internas.
   Basta incluir:  <link rel="stylesheet" href="/assets/crm-ui.css">
                   <script src="/assets/crm-shell.js" defer></script>
   ============================================================ */
(function () {
  var ic = {
    painel: '<path d="M3 13h8V3H3v10Zm0 8h8v-6H3v6Zm10 0h8V11h-8v10Zm0-18v6h8V3h-8Z"/>',
    chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10Z"/>',
    box: '<path d="M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    cap: '<path d="M22 10 12 5 2 10l10 5 10-5Z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
    files: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>',
    link: '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5"/>',
    pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>'
  };

  var GRUPOS = [
    { sec: 'Operação', itens: [
      { t: 'Painel',       h: '/painel',        i: 'painel' },
      { t: 'Atendimento',  h: '/atendimento',   i: 'chat' },
      { t: 'Romaneio',     h: '/romaneio',      i: 'box' },
      { t: 'Comitê',       h: '/comite',        i: 'pin' }
    ]},
    { sec: 'Curso EAD', itens: [
      { t: 'Conteúdo',     h: '/curso-admin',   i: 'cap' },
      { t: 'Alunos',       h: '/curso-alunos',  i: 'users' }
    ]},
    { sec: 'Conteúdo & Sistema', itens: [
      { t: 'Materiais',    h: '/materiais-admin', i: 'files' },
      { t: 'Redirecionamentos', h: '/redirects', i: 'link' },
      { t: 'Monitor',      h: '/monitor',       i: 'pulse' }
    ]}
  ];

  function norm(p) {
    p = (p || '').replace(/\/+$/, '').replace(/\.html$/, '');
    return p === '' ? '/painel' : p;
  }
  var atual = norm(location.pathname);

  function svg(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (ic[name] || '') + '</svg>';
  }

  var html = '';
  html += '<div class="brand"><span class="dot">A</span><span>CRM Ana<small>Silêncio que Grita</small></span></div>';
  GRUPOS.forEach(function (g) {
    html += '<div class="sec">' + g.sec + '</div>';
    g.itens.forEach(function (it) {
      var on = norm(it.h) === atual ? ' active' : '';
      html += '<a class="item' + on + '" href="' + it.h + '">' + svg(it.i) + '<span>' + it.t + '</span></a>';
    });
  });
  html += '<div class="spacer"></div><div class="foot">Ana Carolina Oliveira · CRM</div>';

  var nav = document.createElement('nav');
  nav.className = 'crm-nav';
  nav.innerHTML = html;

  var ov = document.createElement('div');
  ov.className = 'crm-ov';

  var burger = document.createElement('button');
  burger.className = 'crm-burger';
  burger.setAttribute('aria-label', 'Menu');
  burger.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M3 12h18M3 18h18"/></svg>';

  function mount() {
    document.body.appendChild(nav);
    document.body.appendChild(ov);
    document.body.appendChild(burger);
    document.body.classList.add('crm-has-nav');
    burger.addEventListener('click', function () { document.body.classList.toggle('crm-nav-open'); });
    ov.addEventListener('click', function () { document.body.classList.remove('crm-nav-open'); });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) document.body.classList.remove('crm-nav-open'); });
  }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
