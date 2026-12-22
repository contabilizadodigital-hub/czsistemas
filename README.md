# Central do Escritório — CZ Sistemas

A porta de entrada do escritório: um login só, o financeiro de todos os sistemas num lugar e atalho para abrir cada sistema já logado.

- **Portal** (área do cliente + admin)
- **Sistema Contábil** (em homologação)
- **Minhas Finanças**
- **ZapFlow** (WhatsApp, CRM, funil, agenda e financeiro operacional) — código em [`zapflow/`](zapflow/)

## Começar

Requer **Node 22.13+**.

```bash
npm run escritorio:preparar     # 1ª vez e depois de cada atualização: instala e compila a Central e o ZapFlow
npm run escritorio              # sobe os dois, já ligados
```

- Central: <http://localhost:3000> — no primeiro acesso, crie a conta do administrador.
- ZapFlow: <http://127.0.0.1:4180> — entra pela Central.

Na primeira execução os segredos (`SESSION_SECRET`, `SSO_SECRET`, `ZAPFLOW_TOKEN`) são gerados e gravados no `.env`. O ZapFlow é ligado automaticamente: sincronização do financeiro a cada 15 min, endereço no menu e login unificado. `Ctrl+C` para os dois.

Para acessar de outros computadores, veja as variáveis comentadas em [`.env.example`](.env.example) (`CENTRAL_PUBLIC_URL`, `ZAPFLOW_PUBLIC_URL`, `ZAPFLOW_HOST`). Em produção, coloque os dois atrás de HTTPS (Nginx, Caddy, Cloudflare Tunnel).

Desenvolvimento só da Central: `npm run dev`. Dados de demonstração: `npm run seed`. Testes: `npm test`.

## Módulos

| Módulo | O que faz |
|---|---|
| **Visão geral** | Receita recorrente, faturado × recebido, despesas, resultado, atraso, saldo projetado, receita por sistema, faturas em atraso e contas a pagar. |
| **Obrigações** | Quadro de obrigações por cliente (DAS, PGDAS-D, folha, FGTS, DCTFWeb, Reinf, PIS/COFINS, ECD, ECF, IRPF…). Você marca quais obrigações cada cliente tem, gera as tarefas do mês com um clique e marca o andamento, com responsável, prazo e observação. Nada é transmitido ou concluído sozinho. Os prazos padrão são uma referência e podem ser ajustados. |
| **Documentos** | Pendências de documentos dos clientes: você marca o que cada um manda (notas de venda e compra, extratos, movimento dos funcionários, maquininha, faturamento do MEI, inventário, documentos do IR…; catálogo editável, com sugestão por regime), gera a lista do mês e, para cada cliente, a Central monta a mensagem só com o que falta e o prazo. Você abre no WhatsApp, envia, registra o pedido e marca o que chegou (ou “não precisa”). Mostra quem ainda não foi pedido e o que ficou de meses anteriores. Nada é enviado sozinho. |
| **Faturamento** | Faturas de todos os sistemas por mês; gera as cobranças das assinaturas sem duplicar; fatura avulsa; baixa e cancelamento. |
| **NFS-e Nacional** | Nota dos honorários pelo Emissor Nacional (Sefin Nacional), com o certificado A1 do escritório. No Faturamento: coluna **Nota**, “Emitir NFS-e” por fatura e “Emitir notas selecionadas” em lote, sempre com prévia e **Confirmar emissão** (faixa “AMBIENTE DE TESTES” em produção restrita). Rejeições aparecem em português com o link para corrigir e “Tentar novamente” (reaproveita o número da DPS). Nota emitida: DANFSe, XML, copiar chave, mensagem pronta para WhatsApp/e-mail e cancelamento com motivo e confirmação. Opção “preparar ao dar baixa / ao gerar a fatura” (desligada por padrão) só monta a fila **Notas para emitir**. Ver a seção NFS-e abaixo. |
| **Cobrança** | Lista do que está atrasado, vence hoje ou vence nos próximos dias, com a mensagem pronta e o Pix copia e cola da fatura. Nada é automático: você revisa, abre no WhatsApp, envia e registra o contato; a baixa continua manual. Chave Pix e textos em **Cobrança → Configurações da cobrança**. |
| **Conciliação bancária** | Importa o extrato do banco (OFX ou CSV, em UTF-8 ou Latin-1) e sugere qual fatura de cliente (entradas) ou despesa (saídas) cada lançamento paga, pelo valor, pela data e pelo nome ou CPF/CNPJ que aparece no extrato, com o nível de confiança. Nada é baixado sozinho: você marca, confere a escolha de cada linha e clica em “Dar baixa nas marcadas” (a data do extrato vira a data de pagamento). Reimportar o mesmo período não duplica; tarifas e transferências podem ser ignoradas; uma saída sem conta cadastrada (tarifa, compra avulsa) vira despesa em “Lançar como despesa”, com data, valor, fornecedor e categoria já sugeridos para conferir; toda conciliação pode ser desfeita. |
| **Reajuste anual** | Mostra as assinaturas há 12 meses ou mais com o mesmo valor e calcula o novo pelo índice (IPCA, IGP-M…; você informa o acumulado). Para cada uma: mensagem de aviso pronta para o WhatsApp, “Registrar que avisei”, “Aplicar” escolhendo a partir de que mês vale (faturas anteriores ficam com o valor antigo), “Adiar” até uma data com motivo e “Desfazer” no histórico. Assinaturas que vêm do site só são registradas (o valor muda no admin do site). Nada muda sozinho. |
| **Fechados no ZapFlow** | Lista os leads que estão na etapa “Fechado” do funil do ZapFlow e ainda não são clientes. Você confere os dados, escolhe plano, valor e vencimento e clica para criar o cliente e a assinatura (se já existir cliente com o mesmo CPF/CNPJ, a assinatura vai para ele). Opcional: marcar as obrigações do regime. |
| **Origem dos clientes** | De qual canal (Google Ads, indicação, Instagram, Meta Ads, site…) e campanha vêm os leads que viram cliente: leads, quantos chegaram a reunião/proposta, conversão, receita mensal trazida (assinaturas ativas), ticket médio, gasto com anúncios, custo por cliente e dias até fechar, por período. Lê do ZapFlow; só leitura. |
| **Clientes em risco** | Junta sinais de que um cliente pode sair (fatura em atraso, atrasos repetidos, cobranças sem pagamento, documentos que não chegam, plano cancelado, suspenso ou reduzido, e, com o ZapFlow, silêncio no WhatsApp e mensagens sem resposta) e ordena por pontos, com a receita em risco. Para cada um: mensagem de relacionamento pronta, “Registrar conversa” e “Marcar como tudo certo” até uma data. Os de risco alto aparecem no painel inicial. Só alerta; nada é enviado sozinho. |
| **Indicações** | Registra quem indicou quem (cliente ou parceiro de fora, como gerente de banco ou advogado) e a situação (em conversa, virou cliente, não fechou). Ranking de quem indica com o honorário trazido; aponta quem falta agradecer, com mensagem pronta e registro de como agradeceu (mensagem, desconto, presente). Aba “Pedir indicação”: clientes há 6+ meses, sem nenhum sinal de risco, a quem você não pediu nos últimos 6 meses, com a mensagem pronta. A ficha do cliente mostra quem o indicou e quem ele indicou. Nada é enviado sozinho. |
| **Ficha do cliente** (Clientes → clicar no nome) | Tudo do cliente numa tela: honorário mensal, valor em atraso (com botão para a Cobrança), quanto pagou em 12 meses e a pontualidade, obrigações em aberto, a etapa e a origem no ZapFlow com a última mensagem, reuniões e propostas, uma linha do tempo (cadastro, assinaturas, pagamentos, cobranças feitas, obrigações concluídas) e anotações internas. Botões de WhatsApp e Abrir ZapFlow só abrem a conversa; nada é enviado sozinho. Quem não tem acesso ao financeiro não vê valores. |
| **Despesas** | Lançamentos por sistema ou da empresa, por categoria; despesas fixas lançadas mês a mês; contas a pagar vindas do ZapFlow. |
| **Projeção** | Fluxo de caixa de 1 a 36 meses, cenários pessimista/base/otimista e alerta de caixa negativo. |
| **Clientes** | Base unificada dos clientes de todos os sistemas, receita por cliente e histórico. O cadastro já pede regime, WhatsApp (com máscara), CPF/CNPJ (validado), e-mail, endereço (o CEP preenche pelo ViaCEP, no navegador) e horas/mês, e marca as obrigações do regime. Filtros “Sem regime / WhatsApp / obrigações / horas / dados p/ nota” e edição em lote: definir regime, aplicar as obrigações do regime (sem duplicar) e definir horas/mês. O Dashboard mostra o card **Completar cadastro** enquanto faltar algo. |
| **Sistemas** | Status, receita, custo e margem de cada sistema; endereço e login unificado. |
| **Integrações** | Webhook assinado, sincronização por API (manual e automática), API para o Portal e log. Ver [`docs/INTEGRACAO.md`](docs/INTEGRACAO.md). |
| **Usuários e acessos** | Login por pessoa, papéis, sistemas liberados por pessoa, bloqueio, senha temporária e registro de acessos. |

## Usuários e permissões

Cada pessoa entra com o próprio e-mail e senha. O administrador cria a conta em **Usuários e acessos**; a Central gera uma senha temporária e a pessoa troca no primeiro acesso.

| Papel | Pode |
|---|---|
| **Administrador** | Tudo, inclusive usuários, sistemas e integrações. Abre todos os sistemas. |
| **Financeiro** | Ver e editar faturamento, despesas, projeção, clientes e obrigações. |
| **Atendimento** | Abrir os sistemas liberados (ex.: ZapFlow), consultar clientes e cuidar das obrigações. Não vê o financeiro. |
| **Somente leitura** | Ver financeiro e clientes, sem alterar nada. |

Para cada pessoa você escolhe **quais sistemas ela abre** (ex.: atendimento só no ZapFlow). As permissões valem nas telas e no servidor: botões de alterar nem aparecem para quem não pode, e as ações conferem a permissão de novo.

Segurança:
- senhas com scrypt; mínimo de 8 caracteres com letras e números;
- 8 tentativas erradas bloqueiam aquele e-mail naquele IP por 15 minutos;
- bloquear uma pessoa, gerar nova senha ou trocar a senha derruba as sessões dela, **inclusive no ZapFlow**;
- **Minha conta**: trocar senha, sair de todos os outros dispositivos e ver a própria atividade;
- registro de acessos: logins, falhas, sistemas abertos, acessos negados e alterações de usuários.

Quem já usava a versão com senha única (`ADMIN_PASSWORD`): na primeira subida ela vira o login do administrador com o e-mail de `CENTRAL_ADMIN_EMAIL` (padrão `admin@escritorio.local`).

## Login unificado

Entre na Central e abra os sistemas pelo menu **Abrir sistemas** já logado, com o seu nome. Quem abre o ZapFlow direto é levado ao login da Central e volta para dentro dele. Sair de um encerra os dois.

Cada entrada usa um passe assinado de 60 segundos e uso único. No ZapFlow, a pessoa aparece com o mesmo nome e e-mail da Central (papel `admin` para administradores, `operador` para os demais). Se a Central estiver fora do ar, o login próprio do ZapFlow continua em `/?local=1`.

O contrato está em [`docs/INTEGRACAO.md`](docs/INTEGRACAO.md#4-login-unificado-a-central-como-porta-de-entrada): o Portal entra no login unificado implementando as mesmas duas rotas.

## Site do escritório (Portal + Minhas Finanças)

O site em PHP (contabilizadodigital.com) se liga à Central pelo arquivo novo `site/api/central.php`.
- **Portal:** honorários, clientes e despesas do escritório.
- **Minhas Finanças:** assinantes e cobranças. As finanças pessoais criptografadas nunca saem do site.
- **Login unificado:** abre o painel administrativo do site.

Na Central: **Integrações → Site do escritório → Conectar site → Baixar central-config.php**. O passo a passo para a HostGator está em [`site/LEIA-ME.md`](site/LEIA-ME.md).

## ZapFlow → Central

| ZapFlow | Central |
|---|---|
| Contatos com contrato ou recebimento | Clientes |
| Contratos de cliente recorrentes | Assinaturas (entram na receita recorrente e na projeção) |
| Contas a receber | Faturas (vendas sem contato vão para "Vendas avulsas (ZapFlow)") |
| Contas a pagar | Despesas do sistema ZapFlow |
| Leads na etapa “Fechado” | Tela **Fechados no ZapFlow** (cadastro manual como cliente do escritório) |

No ZapFlow, **Consulta → Nichos → Escritório contábil** traz o playbook do escritório: de onde vêm os leads, o funil (Novo lead → Diagnóstico → Reunião → Proposta enviada → Fechado → Perdido) e o botão **Usar estas etapas no meu funil**. Em Propostas há o modelo **Proposta de Honorários Contábeis**.

O token do ZapFlow só dá leitura às rotas `/api/central/*`. O ZapFlow é open source (licença MIT, em `zapflow/LICENSE`).

Para rodar separado, sem o `npm run escritorio`:

```bash
npm run zapflow:install && npm run zapflow:build
SSO_SECRET=... CENTRAL_URL=http://localhost:3000 CENTRAL_TOKEN=... npm run zapflow:start
```

Depois, na Central:
1. Em **Integrações → ZapFlow**, coloque a URL `http://127.0.0.1:4180/api` e o token.
2. Em **Sistemas → ZapFlow**, coloque o endereço `http://127.0.0.1:4180` e marque **Login unificado**.

## NFS-e Nacional

Configurar em **Configurações › Fiscal**: CNPJ, município (IBGE), Simples Nacional, código de tributação nacional, % aproximado dos tributos do Simples, CST/cClassTrib do IBS/CBS, série e próximo número da DPS, e o certificado A1 (.pfx + senha).

- **Ambiente:** começa em **produção restrita** (testes). Só você troca para Produção, na mesma tela, marcando a confirmação; o botão só libera depois de emitir **e** cancelar pelo menos uma nota de teste. O código nunca troca sozinho.
- **Certificado e senha** ficam criptografados (AES-256-GCM) no banco. A chave mestra vem de `NFSE_CHAVE` (32 bytes em hex ou base64) ou é gerada em `data/.chave-nfse` (fora do git). **Guarde esse arquivo junto com o backup**: sem ele o certificado guardado não abre (basta enviar o .pfx de novo).
- **Sem duplicar:** uma nota “viva” por fatura (índice único), trava antes de enviar, número da DPS reservado só depois de os dados estarem conferidos e reaproveitado em rejeição; se o envio ficar sem resposta, a próxima tentativa consulta a DPS na Sefin antes de reenviar.
- **Validação local:** a DPS é conferida nos esquemas XSD oficiais (`nfse-xsd/`) antes de assinar e de novo antes de enviar. Produção restrita usa o leiaute da reforma tributária (IBS/CBS); produção, o 1.01.
- **Registro:** cada chamada aparece em **Integrações** (filtro “NFS-e”), sem XML, certificado ou senha.
- Para testar sem a Sefin: `NFSE_SEFIN_URL`, `NFSE_ADN_URL` e `NFSE_CA` apontam para outro servidor (os testes usam um servidor falso com mTLS).

## WhatsApp da Central

- Menu WhatsApp: **Conversas** e **Vendas em andamento**. Liga por QR Code com o Baileys (biblioteca aberta, sem custo). **Não é a API oficial da Meta**: o número pode ser bloqueado; comece com um número de teste.
- Receber é automático depois de conectar; **enviar é sempre no clique**. Não responde sozinho, não marca como lida e ignora grupos.
- A sessão fica no banco criptografada (AES-256-GCM, a mesma chave dos certificados) e não vai para logs nem para o navegador. Migração `027-whatsapp`, reversível.
- O número é ligado ao cliente pelo telefone do cadastro (DDD + 8 últimos dígitos). Se bater com mais de um, a pessoa escolhe.
- O ZapFlow continua funcionando como antes. Cobrança, documentos e notas seguem saindo por ele.
- Para testar as telas sem ligação: `WHATSAPP_SIMULADO=1` (não envia nada).

## Banco de dados e migrações

As mudanças novas no banco vêm por migrações reversíveis (`src/lib/migracoes.ts`), que rodam sozinhas ao abrir a Central.

```bash
npm run migracao                     # lista as migrações e quando rodaram
npm run migracao -- desfazer <id>    # desfaz <id> e as posteriores (faça backup de data/ antes)
```

## Estrutura

```
src/lib/db.ts               schema SQLite (valores em centavos), migrações e conexão
src/lib/financeiro.ts       geração de faturas/despesas, indicadores e projeção
src/lib/integracoes.ts      webhook HMAC, sincronização, aplicação de eventos
src/lib/usuarios.ts         usuários, papéis, permissões, senhas e auditoria
src/lib/auth.ts             sessão por usuário e chave da API
src/lib/sso.ts              login unificado (passes assinados, saída única)
src/lib/sync-automatico.ts  sincronização periódica (SYNC_INTERVAL_MIN)
src/lib/nfse/*              NFS-e: DPS, XSD, assinatura, certificado, provedor Sefin e serviço (emitir/cancelar)
nfse-xsd/                   esquemas XSD oficiais da NFS-e (produção e produção restrita)
src/app/(painel)/*          telas
src/app/sso, src/app/sair   entrada e saída do login unificado
src/app/api/webhooks/*      entrada de eventos dos sistemas
src/app/api/v1/*            API para o Portal
scripts/escritorio.ts       sobe Central + ZapFlow ligados
scripts/seed-demo.ts        dados de demonstração
scripts/portal-mock.mjs     Portal falso para testar a sincronização
zapflow/                    ZapFlow; ponte em server/central-bridge.mjs e login em server/central-sso.mjs
```

## Próximos passos

- Portal: implementar os webhooks (ou as rotas `/central/*`), consumir `/api/v1/clientes/{cpf_cnpj}/financeiro` na área do cliente e as rotas de login unificado.
- Contábil: quando sair de homologação, mudar o status em **Sistemas** e ligar a integração.
- Mais de um servidor: portar o `SCHEMA` de `src/lib/db.ts` para Postgres.
