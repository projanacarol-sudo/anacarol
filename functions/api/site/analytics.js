/**
 * GET /api/site/analytics?range=7|30|90   (atendente logado)
 * Puxa métricas do Cloudflare Web Analytics (dataset RUM) via GraphQL e
 * devolve totais, série por dia, países, páginas, referrers e dispositivos.
 *
 * Vars: SUPABASE_URL, SUPABASE_ANON_KEY,
 *       CF_ACCOUNT_ID, CF_ANALYTICS_TOKEN, CF_WA_SITE_TAG
 */
export function onRequestOptions() { return new Response(null, { status: 204, headers: cors() }); }

export async function onRequestGet({ request, env }) {
  if (!(await auth(env, request))) return json({ ok: false, erro: "nao_autorizado" }, 401);
  if (!env.CF_ACCOUNT_ID || !env.CF_ANALYTICS_TOKEN || !env.CF_WA_SITE_TAG)
    return json({ ok: false, erro: "config_ausente", falta: ["CF_ACCOUNT_ID","CF_ANALYTICS_TOKEN","CF_WA_SITE_TAG"].filter(k=>!env[k]) }, 200);

  const u = new URL(request.url);
  const dias = Math.min(90, Math.max(1, parseInt(u.searchParams.get("range"),10) || 30));
  const end = new Date();
  const start = new Date(Date.now() - dias * 864e5);
  const vars = { acc: env.CF_ACCOUNT_ID, tag: env.CF_WA_SITE_TAG, start: start.toISOString(), end: end.toISOString() };

  const query = `
  query($acc:String!,$tag:String!,$start:Time!,$end:Time!){
    viewer{ accounts(filter:{accountTag:$acc}){
      tot: rumPageloadEventsAdaptiveGroups(limit:1, filter:{siteTag:$tag, datetime_geq:$start, datetime_leq:$end}){ count sum{visits} }
      serie: rumPageloadEventsAdaptiveGroups(limit:1000, orderBy:[date_ASC], filter:{siteTag:$tag, datetime_geq:$start, datetime_leq:$end}){ count sum{visits} dimensions{ date } }
      paises: rumPageloadEventsAdaptiveGroups(limit:20, orderBy:[count_DESC], filter:{siteTag:$tag, datetime_geq:$start, datetime_leq:$end}){ count dimensions{ countryName } }
      paginas: rumPageloadEventsAdaptiveGroups(limit:20, orderBy:[count_DESC], filter:{siteTag:$tag, datetime_geq:$start, datetime_leq:$end}){ count dimensions{ requestPath } }
      referers: rumPageloadEventsAdaptiveGroups(limit:20, orderBy:[count_DESC], filter:{siteTag:$tag, datetime_geq:$start, datetime_leq:$end}){ count dimensions{ refererHost } }
      disp: rumPageloadEventsAdaptiveGroups(limit:10, orderBy:[count_DESC], filter:{siteTag:$tag, datetime_geq:$start, datetime_leq:$end}){ count dimensions{ deviceType } }
    }}
  }`;

  let r, d;
  try {
    r = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.CF_ANALYTICS_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: vars }),
    });
    d = await r.json();
  } catch (e) { return json({ ok: false, erro: "falha_cloudflare", detalhe: String(e).slice(0,160) }, 200); }

  if (d.errors && d.errors.length) return json({ ok: false, erro: "graphql", detalhe: d.errors.map(e=>e.message).join(" | ").slice(0,300) }, 200);
  const a = d.data && d.data.viewer && d.data.viewer.accounts && d.data.viewer.accounts[0];
  if (!a) return json({ ok: false, erro: "sem_dados" }, 200);

  const tot = a.tot && a.tot[0] ? a.tot[0] : { count: 0, sum: { visits: 0 } };
  const norm = (arr, dim) => (arr || []).map(x => ({ nome: (x.dimensions && x.dimensions[dim]) || "—", total: x.count })).filter(x => x.nome && x.nome !== "—" || x.total);
  return json({
    ok: true, range: dias,
    pageviews: tot.count || 0,
    visitas: (tot.sum && tot.sum.visits) || 0,
    serie: (a.serie || []).map(x => ({ data: x.dimensions.date, pageviews: x.count, visitas: (x.sum && x.sum.visits) || 0 })),
    paises: norm(a.paises, "countryName"),
    paginas: norm(a.paginas, "requestPath"),
    referers: norm(a.referers, "refererHost"),
    dispositivos: norm(a.disp, "deviceType"),
  }, 200);
}

async function auth(env, request) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  try { const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: "Bearer " + token } }); return r.ok; } catch { return false; }
}
function cors() { return { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,OPTIONS", "Access-Control-Allow-Headers": "content-type,authorization" }; }
function json(o, s) { return new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json", ...cors() } }); }
