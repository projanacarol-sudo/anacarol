/**
 * _middleware.js — roteamento por domínio.
 *
 * O domínio ead.silencioquegrita.com é a ÁREA DE MEMBROS do aluno.
 * Nele, só ficam acessíveis o curso, o certificado, as APIs e os
 * arquivos estáticos. A raiz e as telas do CRM são redirecionadas
 * para /curso, para não expor o CRM nesse subdomínio.
 *
 * Qualquer outro domínio (o CRM em lp.anacarolinaoliveira.com.br,
 * etc.) passa direto, sem nenhuma alteração.
 */
export async function onRequest(context){
  const { request, next } = context;
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();

  // Fora do subdomínio do EAD: não mexe em nada.
  if(host !== "ead.silencioquegrita.com"){
    return next();
  }

  const path = url.pathname;

  // APIs sempre passam.
  if(path.startsWith("/api/")) return next();

  // Arquivos estáticos (css, js, imagens, fontes, manifest, sw...) passam.
  // Ou seja: tem extensão e NÃO é uma página .html.
  if(/\.[a-z0-9]+$/i.test(path) && !path.endsWith(".html")) return next();

  // Páginas liberadas para o aluno (com ou sem .html).
  const liberadas = new Set(["/curso", "/curso.html", "/certificado", "/certificado.html"]);
  if(liberadas.has(path)) return next();

  // Tudo o mais (raiz, /index, telas do CRM) vai para a área do aluno.
  return Response.redirect(url.origin + "/curso", 302);
}
