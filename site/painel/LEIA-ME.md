# Painel Contabilizado: instalação (uns 15 min, uma vez só)

Depois de instalado, ele roda sozinho: todo dia puxa Instagram, TikTok, GA4, Search Console,
Google Meu Negócio e Meta Ads pelo Windsor.ai, cria as cobranças dos clientes e (se ligado)
manda um resumo por e-mail toda segunda. Nada disso usa IA nem gasta token.

## 1. Subir os arquivos
cPanel → **Gerenciador de Arquivos** → `public_html/` → envie a pasta `painel` (ela vem pronta no `subir-no-site.zip`).
Endereço final: `https://contabilizadodigital.com/painel/` (é o endereço que a aba **Painel de crescimento** do admin abre;
a Central do Escritório também tem um atalho para ele no menu).

## 2. Criar o banco
cPanel → **Bancos de dados MySQL**:
1. Crie o banco `painel` (vira `seuusuario_painel`)
2. Crie um usuário com senha forte
3. Adicione o usuário ao banco com **Todos os privilégios**

(Se preferir, pode usar o mesmo banco do admin atual: todas as tabelas começam com `pc_` e não mexem nas suas.)

## 3. Configurar
Na pasta `painel`, copie `config.example.php` → `config.php` e preencha:
- dados do banco (passo 2)
- `windsor_api_key`: no windsor.ai, menu do usuário (canto superior direito) → **API Key**
- `cron_token`: qualquer texto aleatório com mais de 16 caracteres
- `whatsapp_numero`: 55 + DDD + número, só dígitos
- `email_resumo`: seu e-mail, se quiser o resumo das segundas

## 4. Primeiro acesso
Abra `/painel/`, crie a senha, vá em **Status** e clique em **Sincronizar agora**.

## 5. Automatizar (cron)
cPanel → **Trabalhos Cron** → "Uma vez por dia" → cole o comando que aparece na tela **Status**.

## 6. WhatsApp
Tela **Links WhatsApp**: troque o link da bio do Instagram/TikTok e do Google pelos links rastreados
e cole o script no rodapé do site. A partir daí cada clique é contado com a origem.

## 7. Financeiro
- **Clientes**: cadastre cada cliente com o honorário e o dia de vencimento. Todo mês a cobrança é criada sozinha.
- **Extrato**: exporte OFX do banco e importe. Despesas são categorizadas pelas regras, PIX de cliente dá baixa
  no honorário automaticamente, e importar de novo o mesmo período não duplica nada.

## As abas
- **Visão geral**: números do período com comparação e alertas
- **Diagnóstico**: nota de 0 a 100 por área, o que está bom ou ruim e o que fazer. No fim, um "resumo para o Claude" para colar numa conversa só quando quiser ir além
- **Tendências**: calendário fiscal com pautas, o que está em alta no Google, o que o público digita e você ainda não cobre, termos quase na 1ª página
- **Projeção**: fechamento previsto do mês, próximos 6 meses e um simulador "e se…?" (não salva nada)

As faixas de bom, atenção e ruim do diagnóstico ficam no topo de `lib/diagnostico.php` (REF) e podem ser ajustadas.

## Incluir métricas novas
Tudo o que é puxado de cada rede está em `lib/fontes.php`: uma linha por métrica.

## Versão de 03/12/2026
- Gráficos carregam de `assets/chart.umd.js` (sem depender de CDN).
- A chave do Windsor nunca aparece em mensagens de erro.
- Novo item `dias_max` no config.php: limita quantos dias o Windsor lê (o plano de teste lê só 30; 0 = sem limite).
- Os dados já coletados no site antigo ficaram nas tabelas `pc_*` do banco de lá. Para levar o histórico, exporte essas tabelas pelo phpMyAdmin e importe no banco novo.
