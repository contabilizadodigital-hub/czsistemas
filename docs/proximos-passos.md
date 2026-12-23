# Próximos passos

Regra que vale para tudo abaixo: **a Central sugere e prepara; você confere e clica.**
Nada é enviado, baixado, emitido ou cancelado sozinho. Toda automação nova precisa de confirmação explícita
e, se um dia for ligada, é por uma opção em Configurações que **só você** liga (desligada por padrão).

Antes de escrever qualquer código destes itens: ler a documentação oficial do banco/gateway.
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

## 2. Envio de mensagens pela Central — ✅ feito (texto, PDF e lote)

> **Enviar pelo WhatsApp** em Cobrança, Documentos, Guias, Notas, Risco, Reajustes, Indicações, Satisfação e Propostas, pela conexão da própria
> Central, com janela de confirmação e situação na conversa. Lembretes ou cobranças disparados por agenda ficam de fora, de propósito.

## 3. Pendências que já existem (NFS-e)

> Passo a passo do teste real de tudo que falta em `docs/homologacao/`.

- [ ] Teste em **produção restrita** com o certificado A1 real.
- [ ] Confirmar, com a resposta real da SEFIN Nacional, os nomes das propriedades do JSON de retorno
      e o caminho do DANFSe (PDF). Ajustar só depois de ver a resposta oficial.

---

## 4. Documentos que chegam sozinhos (Fase 4) — adiado (decisão de 06/12/2026)

> **Decisão:** NFS-e pelo ADN fica para depois (falta o texto do Swagger, que só abre com certificado).
> NF-e pela SEFAZ: não guardar certificado de cliente por enquanto. Retomar daqui quando decidir.

Fontes oficiais lidas (cópia em `docs/fontes/`, consultadas em 06/12/2026):

| Documento | Arquivo | SHA-256 |
|---|---|---|
| Manual dos Contribuintes – Guia das APIs do ADN, v1.1 (03/11/2026), gov.br/nfse | `nfse-manual-contribuintes-api-adn-v1.1-20261103.pdf` | `f3c7cf06…7212` |
| NT 2014.002 v1.40 – Web Service de Distribuição de DF-e (jul/2026), Portal da NF-e | `nfe-nt-2014.002-v1.40-distribuicao-dfe.pdf` | `156dcb17…a029` |

### NFS-e (ADN) — viável com o certificado do escritório
- `GET /DFe/{NSU}` devolve as NFS-e em que o cliente é **emitente, tomador ou intermediário**.
- Com o parâmetro `cnpjConsulta`/`cpfConsulta`, o certificado do escritório consulta o cliente **se o cliente outorgou procuração**
  no Portal de Serviços da Receita Federal (sem procuração: erro E2245). Não precisa guardar certificado de cliente.
- **Bloqueio:** os nomes exatos do caminho, dos parâmetros e das propriedades da resposta estão no Swagger
  (`adn.producaorestrita.nfse.gov.br/contribuintes/docs/index.html`), que **só abre com certificado digital**.
  Sem esse texto, nada é implementado (não inventar campos).
- Plano: botão "Buscar notas no ADN" por cliente (ou para os selecionados, com confirmação), guardar NSU por cliente,
  guardar os XML, e marcar "notas do mês recebidas" em Documentos quando vierem notas daquele mês. Produção restrita primeiro.

### NF-e (SEFAZ, Distribuição DF-e) — limitado
- Autentica pelo **CNPJ base do certificado**: não aceita procuração. Precisaria guardar o **certificado A1 de cada cliente**.
- **Não entrega ao emitente as próprias notas** (rejeição 641): serve para notas **recebidas** (compras), não para as de venda.
- Para o destinatário vem só o **resumo** até ele fazer a manifestação (outro serviço, que é uma transmissão à SEFAZ).
- Regras de uso: sempre continuar do `ultNSU`; com `cStat 137` esperar 1 hora; fora disso bloqueio `656` por 1 hora; só 90 dias para trás.
- Endereço (Portal da NF-e › Relação de Serviços Web): produção `https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx`.

### Arquivos pelo WhatsApp/Portal e extratos para o Cz
- Dependem do Portal e do Cz Sistemas (fora por decisão sua). Ficam para quando liberar.

---

## 5. Fora do escopo agora (só planejamento)

Nada aqui foi pesquisado a fundo nem implementado. Antes de qualquer código: achar a documentação oficial,
guardar cópia em `docs/fontes/` e confirmar custo (só gratuito, salvo decisão sua).

### 5.1 Open Finance para extratos dos clientes
- O que resolveria: extrato do cliente chegando sem ele mandar OFX.
- A verificar: acesso a dados no Open Finance Brasil exige ser instituição participante ou usar um agregador
  autorizado (geralmente pago). Confirmar se existe caminho gratuito e o consentimento por cliente.
- Enquanto isso: OFX/CSV continua manual (Conciliação).

### 5.2 DTE da SEFAZ-ES e domicílio eletrônico da prefeitura
- O que resolveria: avisos e intimações dos órgãos sem entrar em cada portal.
- A verificar: se a SEFAZ-ES e a prefeitura publicam API oficial para leitura das mensagens (com certificado ou procuração).
  Sem API oficial, não há integração (nada de "raspar" site).

### 5.3 CND/CRF automáticas
- O que resolveria: certidões em dia sem emitir uma a uma; os vencimentos já aparecem em Obrigações › Vencimentos.
- A verificar: Receita/PGFN, Caixa (CRF do FGTS), SEFAZ-ES e prefeitura — quais têm API oficial e gratuita.
  A Integra Contador (SERPRO) é paga e ficou de fora.
- Mesmo com API: emissão só no seu clique.

### 5.4 API oficial do WhatsApp (feito em 13/12/2026, falta homologar)
- Feito: cadastro incorporado com coexistência (o app WhatsApp Business continua no celular), modelos por tipo fora das 24 h,
  PDF pela API, webhook pelo site (fila), status real. QR Code continua disponível.
- Requisito da Meta: coexistência só funciona com o app como **Tech Provider** (verificação da empresa + App Review com acesso
  avançado a `whatsapp_business_messaging` e `whatsapp_business_management`).
- Custo (Meta, não do sistema): cobrança por mensagem desde 01/07/2025; 1.000 mensagens de atendimento grátis por mês por número;
  modelos de Utilidade são cobrados. O valor exato em reais não pôde ser lido aqui — confira no WhatsApp Manager antes de usar.
  Mensagens enviadas pelo app no celular continuam grátis.

### 5.5 HTTPS na rede local (adiado por decisão sua, 07/12/2026)
- O que resolveria: abrir a Central de outro computador do escritório com cadeado (hoje ela só escuta no próprio PC, `127.0.0.1`).
- Como seria (gratuito): certificado próprio gerado no PC e instalado nos outros computadores, com `CENTRAL_HOST=0.0.0.0`.
- Enquanto isso: use a Central só no seu computador. Os links para clientes já saem pelo site (HTTPS do site).
