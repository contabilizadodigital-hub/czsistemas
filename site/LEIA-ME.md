# Ligar o site (contabilizadodigital.com) à Central do Escritório

O site em PHP já tem o **Portal** (área do cliente + admin) e o **Minhas Finanças** (`financas.php`).
Estes arquivos ligam os dois à Central sem mudar nenhuma tabela existente:

| Arquivo | O que faz |
|---|---|
| `api/central.php` | **Novo.** Entrega à Central (somente leitura, com token) os clientes, honorários (`mensalidades`) e despesas do escritório (`despesas_escritorio`) como **Portal**, e os assinantes e cobranças (`fin_usuarios`, `fin_cobrancas`) como **Minhas Finanças**. Também faz o login unificado no painel administrativo. **Nunca lê `fin_dados`**: as finanças pessoais criptografadas não saem do site. |
| `api/link.php` e `api/central-links.php` | **Novos.** Páginas que o cliente abre pelos links da Central: proposta (aceitar/recusar), contrato pelo gov.br (baixar e devolver assinado) e pesquisa de satisfação. Funcionam com o computador da Central desligado; as respostas ficam guardadas até a Central buscar e depois são apagadas do site. Criam só as tabelas `central_links` e `central_respostas`. |
| `api/central-guard.php` | **Novo.** Saída única: quem entrou no admin pela Central é deslogado quando sai da Central ou é bloqueado lá. |
| `api/central-config.php` | **Gerado pela Central**, com o token e o segredo. Não vai para o repositório. |
| `.htaccess` | Seu arquivo + 4 linhas no topo para o token chegar ao PHP (a HostGator/LiteSpeed remove o cabeçalho `Authorization`). |
| `admin.html` | Seu arquivo + botão **Entrar pela Central do Escritório** no login e o **Sair** com saída única. Nada mais mudou. |
| `painel/` | **Painel de crescimento** (Instagram, TikTok, Google, Meta Ads, WhatsApp, diagnóstico e projeção). É o que a aba **Painel de crescimento** do admin abre (`/painel/`). Tem login próprio e o próprio `config.php` (não vai no zip). Instalação completa em `painel/LEIA-ME.md`. |

## Passo a passo

1. Na Central, entre como administrador e vá em **Integrações → Site do escritório**. Confira o endereço (`https://contabilizadodigital.com`) e clique em **Conectar site**.
2. Clique em **Baixar central-config.php**.
3. No Gerenciador de Arquivos da HostGator (`public_html`):
   - envie `api/central.php`, `api/central-links.php`, `api/link.php`, `api/central-guard.php` e o `central-config.php` baixado para a pasta `api/`;
   - no **final** do `api/config.php`, acrescente a linha:
     ```php
     @include_once __DIR__ . '/central-guard.php';
     ```
   - substitua o `.htaccess` e o `admin.html` pelas versões desta pasta. Se você mudou algum dos dois depois de me enviar, aplique só as diferenças: as linhas marcadas "CENTRAL DO ESCRITÓRIO" no `.htaccess`, e no `admin.html` o link `lg-central`, o bloco "Central do Escritório: mostra o botão" e a função `doLogout`.
4. Volte em **Integrações** e clique em **Sincronizar agora** no Portal e no Minhas Finanças. Daí em diante a Central sincroniza sozinha a cada 15 minutos.
5. Em **Usuários e acessos**, libere o **Portal** para quem pode entrar no painel administrativo do site.
6. **Painel de crescimento:** envie a pasta `painel` inteira para o `public_html` (fica `public_html/painel/`). Depois siga o `painel/LEIA-ME.md`: copiar `config.example.php` para `config.php`, preencher banco e chave do Windsor, criar a senha e agendar o cron.

## O que vem para a Central

| Site | Central |
|---|---|
| `usuarios` (clientes do escritório) | Clientes do Portal (bloqueado = inativo) |
| Última `mensalidade` de cada cliente | Assinatura "Honorários contábeis" (entra na receita recorrente e na projeção) |
| `mensalidades` | Faturas do Portal (pago = paga; pendente/atrasado = pendente, e a Central marca atraso pelo vencimento) |
| `despesas_escritorio` | Despesas do Portal (meses até o atual = pagas; meses futuros = a pagar) |
| `fin_usuarios` com plano mensal | Assinaturas do Minhas Finanças (cortesia e clientes do escritório não pagam e ficam de fora) |
| `fin_cobrancas` | Faturas do Minhas Finanças |

A data de pagamento das mensalidades vem do registro "pago" do `cobrancas.php`. Quando a baixa foi feita por outro caminho, o site não guarda a data, e a Central usa o vencimento.

## Login unificado no painel do site

- No login do admin aparece **Entrar pela Central do Escritório**. Pelo menu da Central, **Abrir sistemas → Portal** também entra já logado.
- O nome de quem entrou aparece no painel e no `audit_log` do site (ação `sso-central`).
- Sair do site sai da Central, e sair da Central (ou ser bloqueado lá) sai do site no próximo clique.
- O login com usuário e senha do próprio painel continua funcionando normalmente.
- Segurança:
  - o passe vale 60 segundos e só pode ser usado uma vez;
  - passe de outro sistema é recusado;
  - o token só lê dados, e só pelo `central.php`.

> Quem tem o Portal liberado na Central entra no painel administrativo do site com acesso completo, porque o painel não tem níveis de acesso. Libere só para quem já pode usar o admin hoje.

A Central não precisa estar na internet para isso funcionar. É ela que chama o site, e o navegador de quem trabalha no escritório precisa alcançar a Central. Ela pode rodar num computador do escritório (`http://localhost:3000` para quem usa aquele computador) ou num servidor com HTTPS para a equipe toda.
