# Achados

## Revisão das skills (18/12/2026)
Baixadas dos repositórios públicos (commit): diegojgodoi-br/skills-dev-br e4ebd8e, trailofbits/skills c8b8821,
anthropics/skills c82f95b, vercel-labs/agent-skills 18e8440, OthmanAdi/planning-with-files 5ccd672.
Nenhuma depende de serviço pago. Nenhuma pede certificado, senha, config.env ou tokens.

- Scripts das skills-dev-br: só biblioteca padrão, sem rede. Não foram executados (código de terceiro); a lógica será reescrita em TS com testes.
- lgpd: a varredura lê arquivos `.env` → rodar só sem `.env` e fora de `dados/`.
- insecure-defaults: depende de ferramenta de workflow com vários agentes; será aplicada manualmente com as referências.
- frontend-design pede visual "ousado" → conflita com "manter o visual atual"; vale a regra do usuário.
- planning-with-files: tem hooks e leitura de sessões locais → não instalados; só o formato dos arquivos.

## Código
- `src/lib/formatos.ts`: `cnpjValido` usa só dígitos → recusa CNPJ alfanumérico (novas inscrições desde jul/2026, IN RFB 2.229/2024).
- `src/lib/nfse/certificado.ts:51-52` procura CNPJ com `\d{14}` no certificado.
- XSD oficial NFS-e: `TSCNPJ` = `[0-9A-Z]{14}`; `TSIdDPS` = `DPS[0-9]{7}(1[0-9]{14}|2[0-9A-Z]{14})[0-9]{20}` → aceita CNPJ com letras.
- BCB SGS (18/12/2026): endereço `https://api.bcb.gov.br/dados/serie/bcdata.sgs.{codigo}/dados/ultimos/{N}?formato=json` (Portal de Dados Abertos);
  433 = IPCA, 188 = INPC, 189 = IGP-M, "Variação percentual mensal" (páginas do SGS). Resposta `[{"data":"dd/mm/aaaa","valor":"0.18"}]`.
  O WAF do BCB (Azure) passou a responder 403/304 ao servidor na nuvem depois de várias consultas.

## B3 — assinatura gov.br (fonte oficial)
- gov.br/governodigital/pt-br/identidade/assinatura-eletronica: 7 etapas (portal ou app gov.br; conta prata/ouro; login CPF e senha;
  "Escolher arquivo" até 100 MB; clicar onde vai a assinatura e "Assinar digitalmente"; código no app gov.br (notificações ligadas);
  baixar o assinado sem usar "Imprimir"; conferir em validar.iti.gov.br). assinador.iti.br não está liberado na rede da nuvem: não há
  capturas da tela oficial; os desenhos são próprios (sem marca do governo).

## B4 — atualizador
- O iniciador hoje instalado (0.1.0) não tem o atualizador: chegar à 0.2.0 é manual (uma vez).
- O node.exe em uso não pode sair da pasta: a troca de node\ é arquivo por arquivo (renomear o .exe em uso é permitido no
  Windows; a pasta não). A confirmar na homologação no Windows.
- Middleware do Next limita o corpo a 10 MB: a rota /configuracoes/atualizacao ficou fora do matcher (ela confere login e origem).

## Pix — fontes oficiais (18/12/2026)
- Manual do BR Code (bcb.gov.br/content/estabilidadefinanceira/spb_docs/ManualBRCode.pdf) e Manual de Padrões para Iniciação do Pix v2.10.0.
- Diferenças da skill pix-copia-e-cola (vale o oficial): campo Pix pode estar em qualquer ID de 26 a 51 (skill: só 26); GUI sem diferença
  de maiúsculas; acentos permitidos desde a v2.0.0 do BR Code (mantemos sem acento por segurança); valor até 13 caracteres;
  chave aleatória "com a pontuação" (guardamos em minúsculas).
- O exemplo genérico do Manual do BR Code tem txid com hífen; o Manual do Pix pede só letras e números no estático: `lerPix` aponta isso.

## C1 — guias (18/12/2026)
- Layout de boleto/arrecadação: FEBRABAN, pela skill boleto-linha-digitavel (sem diferença encontrada entre a skill e o que foi usado).
  Conferido com as duas linhas reais da referência da skill e com o script dela (boleto.py) para a guia de arrecadação de teste.
- Não há PDFs reais de DAS/DARF/FGTS/DAE no repositório: os rótulos procurados ("Período de Apuração", "Competência", "Pagar este documento até",
  "Data de Vencimento", "Valor Total do Documento", "Valor a recolher") são os usuais nessas guias; conferir com guias reais na homologação §15.
- Guia de arrecadação não traz o vencimento no código de barras: vem só do texto impresso. Identificador 7/9 = valor de referência (não usado).
- PDF escaneado (imagem) não tem texto: fica tudo em branco para preencher. Ler QR Code de imagem ficou de fora (exigiria OCR/decodificador de imagem).
- Certidões (C1.3): sem PDFs reais no repositório. Rótulos usados: "Válida até", "Validade: dd/mm/aaaa a dd/mm/aaaa" (CRF),
  "Validade: dd/mm/aaaa - 180 dias" (CNDT), "Emitida às … do dia", "Expedição", "Informação obtida em". Conferir na homologação §17.
  "Automaticamente" (spec) ficou como: lê e preenche; você confere e clica em "Salvar em Vencimentos" (regra de ouro).
- C2: o contrato do Cz é nosso (docs/INTEGRACAO.md §5); o Cz precisa implementar o envio. Obrigação identificada pela sigla do catálogo
  da Central + competência; a tarefa precisa existir (não é criada pelo evento). O PDF em base64 não vai para o log de eventos.
- C3: anexos recebidos pela API oficial da Meta ainda não são guardados (só pela conexão Baileys/QR). Sugestão de cliente pelos
  8 últimos dígitos do telefone; se bater com mais de um cliente, pede para escolher. NFS-e ADN: o manual só traz GET /DFe/{NSU}; o
  Swagger exige certificado cliente, então não deu para ler os campos. Fica parado até chegar o texto.
- NF-e DistDFe: URL de homologação confirmada na página oficial (hom.nfe.fazenda.gov.br, Relação de Serviços Web, AN). SOAPAction
  não aparece na NT: usado namespace + operação (padrão .asmx); conferir na homologação §20. Sem manifestação do destinatário as notas
  recebidas vêm só como resumo (resNFe); manifestar é ação do cliente e não foi feita. Notas de homologação não vão para o Cz.
- C4: o Portal segue a solução A2 (página publicada no site por token), porque a Central não fica exposta na internet. O "Portal"
  com login do cliente (sistema externo) não está no repositório; a página por link funciona sem ele. Situação "paga" é marcada pelo
  escritório (não há retorno de pagamento da Receita/banco para guias).
- C5: a classificação do pedido é por palavras-chave (sem IA, sem custo); mensagem sem pedido claro não entra. A resposta é
  só informação: sem PDF anexo (boleto ou guia saem pelas telas próprias). "Informe de rendimentos" só confirma o recebimento, porque
  a Central não guarda informes. Mensagens recebidas pela API da Meta entram, porque ficam na tabela messages do app de WhatsApp antigo.
- NFS-e (19/12/2026): o portal publicou XSD 1.02 (08/12) para produção e produção restrita (idênticos). A produção roda 1.01
  (sefin.nfse.gov.br/SefinNacional) e 1.02 (docs em sefin.nfse.gov.br/v2) em paralelo; a Central fica no 1.01 em produção até o
  endereço da API /v2 ser confirmado (Swagger só com certificado; host fora da rede desta sessão). Anexo I v1.02: E0855 (IBS/CBS
  obrigatório com competência >= 01/10/2026), E0322, E0959; cIndOp e gIBSCBS dependem do ind_gIBSCBS da tabela CST/cClassTrib
  (calculadora oficial). Release 4 (Simples Nacional: opSimpNac 4, regApIBSCBSSN, cAtvSN) ainda não está no XSD.
- Diferenças da skill nfse-nacional (nov/2026) com a fonte oficial: a skill põe finNFSe e indDest dentro do IBSCBS (no XSD estão em
  infDPS) e descreve a chave com "código numérico de 9"; pela NT 009 v1.02 item 2.17 agora é série da DPS (5) + 4 alfanuméricos.
- Configurações inseguras (19/12/2026): SESSION_SECRET tem valor de desenvolvimento só fora de produção (o pacote gera um
  aleatório). A 1ª conta (Central e app de WhatsApp antigo) é criada por quem abrir primeiro: seguro porque escutam só em 127.0.0.1; se trocar
  CENTRAL_HOST/ para 0.0.0.0, crie a conta antes. O limite por conta permite que alguém na rede bloqueie o login por
  15 min errando a senha de propósito (troca aceita para impedir tentativas ilimitadas).
