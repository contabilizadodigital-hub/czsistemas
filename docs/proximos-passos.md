# Próximos passos

Regra que vale para tudo abaixo: **a Central sugere e prepara; você confere e clica.**
Nada é enviado, baixado, emitido ou cancelado sozinho. Toda automação nova precisa de confirmação explícita
e, se um dia for ligada, é por uma opção em Configurações que **só você** liga (desligada por padrão).

Antes de escrever qualquer código destes itens: ler a documentação oficial do banco/gateway e do ZapFlow.
Nenhum endpoint, campo ou código será inventado; o que não estiver claro vira pergunta.

---

## 1. Baixa de pagamento com confirmação do banco — ✅ feito (Banco Inter)

> Implementado com a API Cobrança (Boleto com Pix) v3 do **Banco Inter**, seguindo a especificação oficial em `docs/inter/`.
> Em Configurações › Banco Inter: Client ID, Client Secret, certificado (.crt) e chave (.key) da integração, guardados
> criptografados; começa no **sandbox** e só você troca para produção (com confirmação). No Faturamento, menu ⋯ da fatura:
> **Gerar boleto com Pix no Inter** (com confirmação), copiar Pix/linha digitável, PDF e cancelar. O botão
> **Buscar pagamentos no Inter** consulta o banco e mostra "Pagos no Banco Inter" com **Dar baixa** (data e forma vindas do banco);
> valor recebido menor que a fatura aparece como divergência, sem baixa de um clique. Também aparece no Painel.
> **Sem webhook, de propósito:** o webhook do Inter exige um servidor HTTPS público, e a Central roda no seu computador.


**Hoje:** a Cobrança gera o "Pix copia e cola" estático (BR Code) e você dá a baixa à mão
(Faturamento ou Conciliação bancária com o extrato OFX/CSV).

**Objetivo:** quando o banco confirmar um pagamento, a fatura aparecer como
**"Pagamento confirmado pelo banco — dar baixa?"**, com um botão. A baixa continua sendo um clique seu.

### O que precisa ser decidido por você
- [ ] Qual banco ou gateway (ex.: o banco da conta PJ, Asaas, Mercado Pago, Efí/Gerencianet, Inter, etc.).
- [ ] Pix com cobrança dinâmica (QR com `txid` por fatura) ou boleto também.
- [ ] Custo por cobrança/recebimento do gateway escolhido.

### Plano em etapas
1. **Ler a documentação oficial** do gateway escolhido: autenticação, criação de cobrança Pix,
   formato do webhook de pagamento e como validar a assinatura do webhook. Anotar aqui as dúvidas.
2. **Credenciais fora do repositório**: chave/certificado do gateway guardados criptografados como o
   certificado da NFS-e (mesmo cofre), nunca em log nem no front-end. Ambiente de testes (sandbox)
   primeiro; trocar para produção só por você, em Configurações.
3. **Cobrança com identificador**: ao gerar a cobrança de uma fatura (botão, não automático),
   guardar o identificador do gateway (`txid` ou equivalente) na fatura. Migration reversível:
   nova tabela `cobrancas_gateway` (fatura_id, gateway, identificador, valor, status, criado_em).
4. **Webhook de entrada**: rota nova, separada da `/api/webhooks/[slug]` dos sistemas, que:
   - valida a assinatura conforme a documentação do gateway (rejeita o que não validar);
   - grava o evento no Registro de eventos (sem dados sensíveis);
   - **não dá baixa**: só marca a fatura como "confirmado pelo banco" e guarda valor e data informados.
5. **Tela**: no Faturamento e na Conciliação, as faturas "confirmadas pelo banco" aparecem no topo
   com **Dar baixa** (um clique, com a forma de pagamento e a data já preenchidas) e **Não é este**.
   No Painel, entra em "Precisa de atenção hoje" → grupo Cobrança.
6. **Conferência**: valor recebido diferente do valor da fatura nunca vira sugestão de baixa total;
   aparece como divergência para você decidir.
7. **Testes**: webhook com assinatura válida/inválida, evento repetido (idempotência),
   valor divergente, fatura já paga/cancelada.

### Fica de fora (de propósito)
- Baixa sem o seu clique.
- Envio de cobrança automático pelo gateway (e-mail/SMS do próprio gateway desligados).

---

## 2. Envio de mensagens pelo ZapFlow (em vez de abrir o WhatsApp) — ✅ feito (texto e PDF)

> Implementado: botão **Enviar pelo ZapFlow** em Cobrança, Documentos, Risco, Reajustes, Indicações e no menu da nota fiscal,
> com janela de confirmação, uma mensagem por clique e chave contra envio duplicado. Rota `POST /central/enviar` no ZapFlow
> (ver `docs/INTEGRACAO.md`). Na Cobrança, o envio registra o contato na fatura. Anexos em PDF (boleto com Pix do Inter e DANFSe) pela rota
> `POST /central/enviar-arquivo`, marcados na própria janela de confirmação; por enquanto só com o WhatsApp conectado por QR Code.

**Hoje:** Cobrança, Documentos, Risco, Reajustes e Notas montam a mensagem e o botão abre o
WhatsApp (wa.me) com o texto pronto. A Central já lê do ZapFlow (fechados, origem, conversas para o Risco).

**Objetivo:** um botão **"Enviar pelo ZapFlow"** ao lado do "Abrir no WhatsApp", que manda **aquela**
mensagem, para **aquele** contato, só quando você clica — e registra o contato na Central.

### Plano em etapas
1. **Confirmar na documentação/código do ZapFlow** se existe rota para enviar mensagem a um contato
   (e qual: caminho, campos, autenticação, limites). Se não existir, ela é criada no ZapFlow primeiro,
   com o mesmo token que a Central já usa (`api_token`), e documentada em `docs/INTEGRACAO.md`.
2. **Uma mensagem por clique**: sem envio em lote. Se um dia houver "enviar para os selecionados",
   será com lista de conferência e confirmação explícita mostrando quantas mensagens sairão.
3. **Janela de confirmação** (mesmo padrão do `BotaoConfirmar`): mostra o número, o nome e o texto final
   antes de enviar. Botões: Voltar / Enviar.
4. **Registro**: cada envio grava em `cobranca_contatos` (ou na tabela da tela de origem) com
   "enviado pelo ZapFlow", data e quem enviou; erro do ZapFlow aparece na tela e no Registro de eventos.
5. **Sem ZapFlow conectado**: o botão não aparece; continua só o "Abrir no WhatsApp".
6. **Anexos** (PDF da nota/DANFSe, boleto): só depois que o envio de texto estiver estável, e
   apenas se a rota do ZapFlow aceitar arquivo (confirmar na documentação).
7. **Testes**: ZapFlow fora do ar, token inválido, telefone sem WhatsApp, clique duplo (não enviar duas vezes).

### Fica de fora (de propósito)
- Lembretes ou cobranças disparados por agenda.
- Respostas automáticas.

---

## 3. Pendências que já existem (NFS-e)

> Passo a passo do teste real de tudo que falta em `docs/homologacao/`.

- [ ] Teste em **produção restrita** com o certificado A1 real.
- [ ] Confirmar, com a resposta real da SEFIN Nacional, os nomes das propriedades do JSON de retorno
      e o caminho do DANFSe (PDF). Ajustar só depois de ver a resposta oficial.
