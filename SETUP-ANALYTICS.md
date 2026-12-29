# Acessos do site no CRM (Microsoft Clarity) — Setup

Tela **Gestão → Acessos do site** mostra um resumo dos **últimos 3 dias** do Clarity
(sessões, páginas/sessão, países, páginas, origem, dispositivos, SO) + um botão que
abre o painel completo do Clarity (mapas de calor e gravações de sessão).

Por que só 3 dias no CRM: a API do Clarity permite consultar apenas os últimos 1-3 dias
e no máximo 10 consultas/dia. Por isso o CRM guarda um cache (6h) e, para histórico
profundo e heatmaps, o lugar é o painel do próprio Clarity (botão na tela).

## 1) Criar o projeto no Clarity e instalar no site
1. Acesse https://clarity.microsoft.com → entre → **crie um projeto** para o site (ex.: silencioquegrita.org).
2. Pegue o **código de rastreamento** (Settings → Setup) e instale no site (o dev do site adiciona o `<script>` do Clarity em todas as páginas).

## 2) Gerar o token da API
No Clarity: **Settings → Data Export → Generate new API token** → dê um nome → copie o token (é um JWT, aparece uma vez).

## 3) Variáveis no Cloudflare (CRM → Settings → Environment variables → Production)
- `CLARITY_API_TOKEN` = o token gerado no passo 2 (marque como **Secret**)
- `CLARITY_PROJECT_URL` = (opcional) o link do seu projeto no Clarity, ex.: `https://clarity.microsoft.com/projects/view/XXXXXXXX/dashboard` — assim o botão "Abrir Clarity" abre direto no projeto. Se não puser, o botão abre o clarity.microsoft.com.

Salve e faça **Retry deployment**.

## 4) Banco (Supabase → SQL Editor)
Rode `supabase/62_clarity_cache.sql` (cria a tabela de cache). Depois de rodar SQL,
se o CRM "zerar" (banco Unhealthy), dê um **Restart** no projeto Supabase.

## 5) Liberar acesso
Colaboradores → Acessos → **Acessos do site** (`pg_site`).

## Observações
- Só aparece dado depois que o Clarity estiver instalado no site **e** o site tiver visitas reais.
- Botão **↻** reconsulta o Clarity (respeitando o limite diário; se estourar, mostra o último cache).
- As variáveis antigas do Cloudflare Web Analytics (`CF_WA_SITE_TAG`, `CF_ANALYTICS_TOKEN`,
  `CF_ACCOUNT_ID`) não são mais usadas por esta tela — pode deixar ou remover, tanto faz.
