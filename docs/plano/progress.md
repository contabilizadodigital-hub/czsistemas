# Progresso

## 18/12/2026
- Revisão das 11 skills feita; resumo enviado ao usuário. Nada implementado ainda.
- Item 1 feito: `src/lib/formatos.ts` (normalizarDocumento, dvCnpj, avisoDocumento, avisoCep) usado em clientes, propostas,
  fechados, Fiscal, NFS-e (Id da DPS segue o XSD `2[0-9A-Z]{14}`), Inter, API v1 e app de WhatsApp antigo. `site/api/documentos-br.php` para o Portal,
  com teste que compara PHP e TS. Dados de teste com DV errado corrigidos. 118 testes ok, build ok, capturas PC/celular.
- IE não foi feita: a Central não guarda IE e a regra é de cada SEFAZ (precisa da documentação oficial).
- Item 2 (B1) feito: card "Abrir [mês]" no Painel (`src/lib/abrir-mes.ts`, ação `abrirMesAcao`). Prévia exata (transação desfeita),
  confirmação, tudo numa transação, respeita o perfil, auditoria. `transacao` aninhada vira SAVEPOINT. 122 testes, build, capturas PC/celular.
- Item 3 (B2) feito: `src/lib/indices-bcb.ts` (SGS 433/188/189, últimos 12, produto das variações), botão "Atualizar pelo Banco Central"
  em Reajuste › Índice e mensagem, mantém o último valor se falhar. Testes com fetch falso; formato conferido com respostas reais.
  A API real passou a recusar o servidor na nuvem (WAF, 403/304) depois de algumas consultas: homologar no PC (roteiro §11).
- Item 4 (B3) feito: passo a passo em 4 etapas com desenhos próprios no link (Central `/p/[token]` e site `link.php`),
  texto resumido das 7 etapas oficiais em gov.br/governodigital (Assinatura Eletrônica). Botão "Tive dificuldade / prefiro assinar
  de outro jeito" → resposta `contrato_ajuda` → Meu dia › Propostas; "Já falei com o cliente". Dias sem retorno na proposta e na lista,
  lembrete pronto a partir de 2 dias. Migração 014 reversível. 129 testes (inclui o PHP de verdade), build, capturas PC/celular.
- Item 5 (B4) feito: `src/lib/atualizacao.ts` + `src/lib/zip.ts` (leitor próprio, confere CRC). Configurações › Diagnóstico mostra a
  versão (package.json + versao.json do pacote) e "Atualizar a Central" (só no pacote). Envio → confere (só app/node/.exe/textos,
  nada de dados) → backup criptografado → extrai em dados\atualizacao\nova. Ao abrir, o iniciador em uso copia os bancos, troca o
  programa, abre a versão nova "em teste" (migrações + quick_check + Central e app de WhatsApp antigo respondendo, 3 min) e volta tudo se falhar.
  Rota fora do middleware (limite de 10 MB). Versão 0.2.0. 136 testes; E2E real no Linux com o iniciador de verdade: 0.2.0 → 0.2.1
  deu certo; 0.2.1 → 0.2.2 quebrada voltou para a 0.2.1. Falta confirmar no Windows a troca do node.exe/.exe em uso.
- Item 6 (Pix) feito: `src/lib/pix.ts` (gerar, ler e conferir; chave no formato do DICT) e o gêmeo `site/api/pix-br.php`
  (teste compara os dois). Cobrança usa o gerador único; a chave é conferida ao salvar; erro do gerador aparece na tela; "Confira:
  chave · valor · nome" debaixo do código; Pix do Inter conferido (estrutura e CRC) antes de mostrar o botão de copiar.
  Bate com o exemplo oficial do Manual de Padrões (CRC 1D3D). 142 testes, build, capturas PC/celular.
- Item 7 (C1 guias por upload) feito: aba Obrigações › Guias e "Enviar guias deste cliente" na ficha. PDFs (até 20, 9 MB) lidos com
  pdf.js (Apache-2.0, só texto, sem canvas) → sugere cliente (CNPJ/CPF de um cliente só), tipo, competência, valor, vencimento, linha
  digitável (DVs conferidos, `src/lib/boleto.ts`) e Pix (`lerPix`). O que não achar fica em branco. Conferência em lote; confirmar liga à
  obrigação (uma candidata só) e a passa para "em andamento" = "Guia gerada". Guias do mês com Enviar (WhatsApp/app de WhatsApp antigo com o PDF, tipo
  "guia" e modelo `guia_imposto` no app de WhatsApp antigo). Migração 015 reversível. Correção: rotas de formulário (guias e atualização), sair e SSO
  conferem a origem e redirecionam pelo Host (no pacote o servidor escuta em 127.0.0.1 e o navegador abre localhost). 152 testes, build,
  pacote autocontido testado, capturas PC/celular.
- Item 8a (C1.2 Obrigações › Governo) feito: aba Governo. Caixas postais por cliente (e-CAC, DTE SEFAZ-ES, prefeitura), ligadas em
  "Configurar caixas e frequência" (e-CAC sugerido para todos na primeira vez; frequência por órgão, padrão 7 dias). "Conferido, nada novo"
  grava a data. "Registrar mensagem" (cliente, órgão, assunto, recebida, prazo, observação, anexo PDF/PNG/JPG até 3 MB conferido pelo
  conteúdo) também conta como conferência. Meu dia: mensagens com prazo em até 7 dias e, por órgão, caixas atrasadas. A Central não acessa
  nenhum portal. Migração 016 reversível. 155 testes, build, capturas PC/celular.
- Item 8b (C1.3 certidões) feito: Vencimentos › Enviar certidões. Lê CND federal, CRF do FGTS, CNDT, estadual, municipal e relatório de
  situação fiscal (cliente pelo CNPJ, situação, emissão, validade; "válida por N dias" é calculada com aviso). Conferir e "Salvar em
  Vencimentos" em lote (mesma certidão do cliente = renovação). PDF guardado e aberto pela lista. Migração 017 reversível. 158 testes,
  build, capturas PC/celular.
- Item 8c (C2 Cz + Fechamento) feito: eventos do Cz no webhook do sistema contábil (obrigacao.pronta, obrigacao.entregue com recibo,
  guia.gerada para conferir, fechamento.etapa) e leitura opcional GET /central/andamento. Aba Obrigações › Fechamento (6 etapas,
  travados = 5+ dias, marcação manual de lançado/apurado). Guia enviada registrada (app de WhatsApp antigo sozinho, ou "Marcar como enviada").
  Migração 018 reversível. 161 testes, build, E2E com webhook assinado, capturas PC/celular.
- Item 8d (C3 parte 1, Arquivos recebidos) feito: app de WhatsApp antigo guarda anexos do WhatsApp (Baileys, até 5 MB) e entrega à Central no
  clique em "Buscar no WhatsApp"; Portal/app de WhatsApp antigo podem empurrar pelo evento arquivo.recebido. Aba Documentos › Arquivos recebidos com
  cliente/tipo/item sugeridos e confirmação em lote (checklist marcado, guia vai para Guias › Conferir). Extratos para o Cz por
  /api/v1/cz/pendentes e /recebidos. Migração 019 reversível. 165 testes, build, E2E com app de WhatsApp antigo falso, capturas PC/celular.
- Item 8e (C3 parte 2, NF-e DistDFe) feito: certificado A1 do cliente na ficha (criptografado, validade em Vencimentos), busca na
  SEFAZ só no clique (ficha ou lote em Documentos), ultNSU/maxNSU e espera de 1 h, checklist de notas marcado, notas de produção para o
  Cz em /api/v1/cz/pendentes. Ambiente começa em homologação; troca manual com confirmação. Migração 020 reversível. 169 testes, build,
  E2E com SEFAZ falsa por mTLS, capturas PC/celular.
- Item 9 (C4 Portal do cliente) feito: página por cliente no site (link.php, tipo portal) com O que fazer, Guias (Pix, código de
  barras, PDF, situação), Andamento (Fechamento simplificado), Enviar documentos (vai para Arquivos recebidos), Documentos da empresa
  (+ certidões) e Resumo do mês (evento resumo.mes do Cz). Publicação só no clique (ficha ou Guias em lote), marcar paga, avisos de
  vencimento em lote pelo app de WhatsApp antigo com confirmação, item no Meu dia. Migração 021 reversível. 173 testes, build, E2E com o site PHP
  real (servidor embutido + SQLite), capturas PC/celular.
- Item 10 (C5 autoatendimento, modo sugestão) feito: o app de WhatsApp antigo entrega as mensagens com pedido padrão (GET /api/central/pedidos,
  só leitura); Relacionamento › Pedidos do WhatsApp mostra a resposta sugerida (faturas/Inter, guias, checklist, certidões válidas,
  link do Portal), editável, enviada só depois da confirmação; Descartar; trocar cliente; item no Meu dia. Migração 022 reversível.
  176 testes, build, E2E com app de WhatsApp antigo falso, capturas PC/celular.
- Item 9 (revisão NFS-e + IBS/CBS) feito: produção restrita passou ao leiaute 1.02 (XSD oficial de 08/12/2026, NT 009 v1.02);
  versão da DPS/evento por ambiente; cNBS na ordem certa em cada leiaute (no 1.01 vinha fora de ordem: erro que já existia);
  conferência de cClassTrib começando pelo CST (E0959) e NBS obrigatório com IBS/CBS (E0322); chave nova com letras aceita.
- Item 11 (configurações inseguras) feito: app de WhatsApp antigo aceita login só da própria origem (antes: qualquer localhost/rede local);
  limite de tentativas também por conta (o IP vem de cabeçalho que pode ser trocado) e mapa de tentativas limitado; cabeçalhos
  X-Frame-Options/nosniff/Referrer-Policy na Central e X-Frame-Options no link.php. Conferido sem mudança: segredos gerados na 1ª
  execução, Central/app de WhatsApp antigo só em 127.0.0.1 por padrão, tokens comparados em tempo constante, PHP sem erros na tela.
- Item 12 (E2E) feito: 30 telas principais abertas logado no PC (1400px) e no celular (iPhone 13), com banco de exemplo, site PHP
  e app de WhatsApp antigo falsos: nenhuma com erro de página, erro no console ou rolagem lateral no celular. Os fluxos de cada parte (emitir,
  cobrar, guias, arquivos, portal, pedidos) já tinham E2E próprio com capturas.
