# Acessos do site no CRM (Cloudflare Web Analytics) — Setup

Tela **Gestão → Acessos do site** mostra page views, visitas, série por dia, países,
páginas mais vistas, referrers e dispositivos, puxando do Cloudflare Web Analytics.

Enquanto não estiver configurado, a tela abre e mostra um aviso dizendo o que falta.
**Fazer quando o site novo (Cloudflare Pages) estiver no ar**, pois só aí há dados.

## 1) Ativar o Web Analytics no site novo
Cloudflare → **Web Analytics** → adicionar o site `silencioquegrita.com.br` (ou ligar no
projeto Pages). Copie o **Site Tag** (um id hex). Não precisa de banner de cookie.

## 2) Criar um token de leitura de analytics
Cloudflare → **My Profile / Account → API Tokens → Create Token**:
- Permissão: **Account · Account Analytics · Read**
- Escopo: a conta da Ana
Copie o token (aparece uma vez só).

## 3) Pegar o Account ID
Cloudflare → qualquer página da conta → **Account ID** (barra lateral).

## 4) Variáveis no Cloudflare (CRM → Pages → Settings → Environment variables → Production)
- `CF_ACCOUNT_ID`     = o Account ID
- `CF_ANALYTICS_TOKEN`= o token do passo 2
- `CF_WA_SITE_TAG`    = o Site Tag do passo 1

Salve e faça **Retry deployment**.

## 5) Liberar acesso
Colaboradores → Acessos → **Acessos do site** (`pg_site`). Admin/dono já vê.

## Observação técnica
A consulta usa o dataset RUM `rumPageloadEventsAdaptiveGroups` (page views = `count`,
visitas = `sum.visits`). Os nomes de alguns campos podem variar por conta; quando o token
estiver ativo, se algum bloco vier vazio ou com erro "graphql", me avise o texto do erro
que eu ajusto o nome do campo (ex.: navegador/SO) via introspecção. Os principais
(país, página, referrer, dispositivo, série por dia) seguem o padrão documentado.
