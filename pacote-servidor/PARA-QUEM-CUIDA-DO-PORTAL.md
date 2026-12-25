# Central do Escritório: para quem cuida do Portal

O escritório vai deixar de usar a Central no computador e usar na internet, ligada ao admin do Portal.

## O que é
- Aplicação Next.js 15 / Node 22, SQLite (`node:sqlite`), um processo só, com WhatsApp (Baileys) e tarefas periódicas.
- **Não é PHP e não dá para colar dentro do `admin.html`.** Roda num subdomínio próprio com HTTPS; o admin só ganha um link.
- Reescrever em PHP seria outro projeto. Não faça isso sem o dono pedir: há emissão de NFS-e e cobrança reais.

## Como sobe
- Pasta `1-central` fora da pasta pública. Início: `servidor.cjs`. Porta: `PORT` (a hospedagem define). Escuta em 127.0.0.1.
- Dados: `1-central/dados`. Mude com `CENTRAL_DADOS`. Não versionar, não publicar, não apagar.
- `servidor.cjs` recusa abrir em `public_html`, sem `https` em `CENTRAL_PUBLIC_URL`, sem administrador ou com outra instância aberta.
- Uma instância só. O proxy precisa mandar `X-Forwarded-Proto`, `X-Forwarded-Host` e `X-Forwarded-For` e sobrescrever o que vier do visitante.
- Não precisa de `npm install`.

## Ligação com o Portal
- A Central lê: `GET {site}/api/central.php?sistema=portal&recurso=...` com `Authorization: Bearer {CENTRAL_TOKEN}`.
- Login unificado: a Central gera um passe assinado (HMAC, 60 s, uso único) e o `central-escritorio.php` confere.
- `central-config.php` (`CENTRAL_URL`, `CENTRAL_TOKEN`, `CENTRAL_SSO_SECRET`) é baixado da Central nova.
- Contrato completo: `4-codigo-fonte/docs/INTEGRACAO.md`.

## Não faça
- Não substitua `api/config.php`, `api/central.php`, `api/central-guard.php`, `admin.html` ou `.htaccess` por versões daqui.
- Não ponha segredo em HTML, JavaScript, repositório ou log. Não peça segredos por mensagem ao dono.
- Não use iframe (`X-Frame-Options: SAMEORIGIN`).
- Não ligue cobrança, emissão, envio ou baixa automáticos: tudo depende do clique de uma pessoa.
- Não troque ambiente de teste por produção: só o dono faz isso, na tela.
- Não rode com dados reais em paralelo com a Central antiga: repete a numeração da NFS-e e derruba o WhatsApp.
