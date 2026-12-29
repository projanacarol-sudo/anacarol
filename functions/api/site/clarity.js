/**
 * GET /api/site/clarity        (atendente logado)
 * GET /api/site/clarity?force=1 (reconsulta ignorando o cache)
 * Resumo do Microsoft Clarity (últimos 3 dias). A API do Clarity permite só
 * 10 consultas/dia, então guardamos em cache (6h) na tabela clarity_cache.
 *
 * Vars: SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY,
 *       CLARITY_API_TOKEN, CLARITY_PROJECT_URL (opcional, link do painel)
 */
export function onRequestOptions() { return new Response(null, { status: 204, headers: cors() }); }

const CACHE_HORAS = 6;
const CLARITY = "https://www.clarity.ms/export-data/api/v1/project-live-insights";

export async function onRequestGet({ request, env }) {
  if (!(await auth(env, request))) return json({ ok: false, erro: "nao_autorizado" }, 401);
  if (!env.CLARITY_API_TOKEN) return json({ ok: false, erro: "config_ausente", falta: ["CLARITY_API_TOKEN"] }, 200);

  const force = new URL(request.url).searchParams.get("force") === "1";
  const painel = env.CLARITY_PROJECT_URL || "https://clarity.microsoft.com/";

  // cache
  let cache = null;
  try { const c = await rest(env, "GET", "/rest/v1/clarity_cache?id=eq.1&select=dados,atualizado_em"); cache = Array.isArray(c) ? c[0] : null; } catch {}
  const fresco = cache && cache.atualizado_em && (Date.now() - new Date(cache.atualizado_em).getTime() < CACHE_HORAS * 3600e3);
  if (!force && fresco && cache.dados) return json({ ok: true, cache: true, painel, atualizado_em: cache.atualizado_em, ...cache.dados }, 200);

  // consulta o Clarity (2 chamadas: país/dispositivo/SO e página/origem)
  const H = { Authorization: "Bearer " + env.CLARITY_API_TOKEN, "Content-Type": "application/json" };
  let A, B;
  try {
    [A, B] = await Promise.all([
      fetch(`${CLARITY}?numOfDays=3&dimension1=Country&dimension2=Device&dimension3=OS`, { headers: H }),
      fetch(`${CLARITY}?numOfDays=3&dimension1=URL&dimension2=Source`, { headers: H }),
    ]);
  } catch (e) {
    if (cache && cache.dados) return json({ ok: true, cache: true, aviso: "falha_clarity", painel, atualizado_em: cache.atualizado_em, ...cache.dados }, 200);
    return json({ ok: false, erro: "falha_clarity", detalhe: String(e).slice(0, 160) }, 200);
  }
  if (A.status === 429 || B.status === 429) {
    if (cache && cache.dados) return json({ ok: true, cache: true, aviso: "limite_diario", painel, atualizado_em: cache.atualizado_em, ...cache.dados }, 200);
    return json({ ok: false, erro: "limite_diario", painel }, 200);
  }
  if (!A.ok) return json({ ok: false, erro: "clarity " + A.status, detalhe: (await A.text()).slice(0, 160), painel }, 200);

  const infoA = traffic(await A.json().catch(() => []));
  const infoB = B.ok ? traffic(await B.json().catch(() => [])) : [];

  const sessoes = soma(infoA, "totalSessionCount");
  const bots = soma(infoA, "totalBotSessionCount");
  const pps = media(infoA, "PagesPerSessionPercentage", "totalSessionCount");
  const dados = {
    sessoes, bots, pps,
    paises: agrupar(infoA, ["Country", "Country/Region", "country"]),
    dispositivos: agrupar(infoA, ["Device", "device"]),
    so: agrupar(infoA, ["OS", "os"]),
    paginas: agrupar(infoB, ["URL", "Url", "url"]),
    origem: agrupar(infoB, ["Source", "source"]),
  };

  const agora = new Date().toISOString();
  try {
    await rest(env, "PATCH", "/rest/v1/clarity_cache?id=eq.1", { dados, atualizado_em: agora }, { Prefer: "return=minimal" });
  } catch {}

  return json({ ok: true, cache: false, painel, atualizado_em: agora, ...dados }, 200);
}

/* pega a informação da métrica "Traffic" (tem as contagens de sessão) */
function traffic(arr) {
  if (!Array.isArray(arr)) return [];
  const t = arr.find(m => (m.metricName || "").toLowerCase() === "traffic");
  return t && Array.isArray(t.information) ? t.information : [];
}
function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
function soma(info, campo) { return info.reduce((a, r) => a + num(r[campo]), 0); }
function media(info, campo, pesoCampo) {
  let s = 0, p = 0; for (const r of info) { const w = num(r[pesoCampo]); s += num(r[campo]) * w; p += w; }
  return p ? +(s / p).toFixed(2) : 0;
}
function chave(row, nomes) { for (const n of nomes) if (row[n] != null && row[n] !== "") return String(row[n]); return null; }
function agrupar(info, nomes) {
  const m = {};
  for (const r of info) { const k = chave(r, nomes); if (!k) continue; m[k] = (m[k] || 0) + num(r.totalSessionCount); }
  return Object.entries(m).map(([nome, total]) => ({ nome, total })).sort((a, b) => b.total - a.total).slice(0, 12);
}

async function auth(env, request) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  try { const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: "Bearer " + token } }); return r.ok; } catch { return false; }
}
async function rest(env, method, path, body, extra) {
  const r = await fetch(env.SUPABASE_URL + path, {
    method, headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_KEY, "Content-Type": "application/json", ...(extra || {}) },
    body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); try { return t ? JSON.parse(t) : null; } catch { return null; }
}
function cors() { return { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,OPTIONS", "Access-Control-Allow-Headers": "content-type,authorization" }; }
function json(o, s) { return new Response(JSON.stringify(o), { status: s || 200, headers: { "Content-Type": "application/json", ...cors() } }); }
