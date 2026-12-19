# Homologação

Lista do que está pronto no código e ainda precisa ser testado com os serviços de verdade, no seu computador.
Quando um item for aprovado, marque o `[x]` aqui.

## Situação

| Item | Código | Teste com servidor simulado | Teste real |
|---|---|---|---|
| Banco Inter: boleto com Pix, buscar pagamentos, baixa | ✅ | ✅ | ⏳ sandbox |
| NFS-e: emissão, DANFSe, cancelamento | ✅ | ✅ | ⏳ produção restrita com o A1 |
| ZapFlow: envio de texto | ✅ | ✅ | ⏳ |
| ZapFlow: envio de PDF (boleto e DANFSe) | ✅ | ✅ | ⏳ WhatsApp por QR Code |
| Contrato da proposta assinado pelo gov.br (gratuito) | ✅ | ✅ | ⏳ assinatura real no assinador.iti.br |
| Links de proposta, contrato e NPS pelo site (PC desligado) | ✅ | ✅ (PHP local) | ⏳ no site de verdade |
| ZapSign (opcional, pago): contrato, situação, cancelamento | ✅ | ✅ | não usado |

---

## Roteiro de teste real

Tudo abaixo já foi testado com servidores falsos que respondem como a documentação oficial.
O que falta é a resposta **de verdade** de cada serviço. Faça na ordem, sempre em ambiente de testes primeiro.
Se algo der erro, copie a mensagem que aparece na tela (ela não mostra senhas nem chaves) e mande para o Claude.

Antes de tudo: `git pull`, `npm install`, `npm run build` e abra a Central.

---

## 1. Banco Inter (sandbox)

**Preparar, no Internet Banking PJ do Inter**
- [ ] Integrar › Nova integração, com as permissões de **Cobrança** (consultar e emitir boletos) e, para o saldo da Projeção, **Extrato (consulta)**.
- [ ] Baixar o certificado (`.crt`) e a chave (`.key`) e anotar o Client ID e o Client Secret.
- [ ] Se o Inter oferecer integração de **sandbox** separada, usar essa primeiro.

**Na Central**
- [ ] Configurações › Banco Inter: informar Client ID e Client Secret, enviar o `.crt` e o `.key` → aparece "Credenciais do Inter guardadas" com a validade.
- [ ] **Testar conexão** → "Conexão com o Inter (sandbox) funcionando".
  - Se der erro 401: Client ID/Secret ou certificado de outra integração.
  - Se der erro 403: faltam as permissões de Cobrança na integração.
- [ ] Escolher um cliente de teste com endereço completo (rua, cidade, UF, CEP) e uma fatura pendente de pelo menos R$ 2,50.
- [ ] Faturamento › menu ⋯ da fatura › **Gerar boleto com Pix no Inter…** › Gerar.
- [ ] Em alguns segundos, **Buscar pagamentos no Inter** → a fatura mostra "Inter: A receber".
- [ ] Menu ⋯: **Copiar Pix do Inter**, **Copiar linha digitável** e **Baixar boleto (PDF)** funcionam.
- [ ] No sandbox, pagar o boleto (se o Inter oferecer a opção de simular pagamento) e clicar em **Buscar pagamentos no Inter** →
      aparece em "Pagos no Banco Inter" (Faturamento e Painel) com **Dar baixa**.
- [ ] **Dar baixa** → fatura paga com a data e a forma (Pix ou boleto) vindas do Inter.
- [ ] Gerar outro boleto e testar **Cancelar no Inter…** → a fatura continua pendente.
- [ ] Opcional: dar baixa à mão numa fatura com boleto aberto → aparece "Boleto ainda aberto no Inter" com o botão de cancelar.
- [ ] Análises › Projeção › **Atualizar saldo do Inter** → "Saldo hoje" mostra o saldo do banco e a diferença para a Central.
      Sem a permissão de Extrato, aparece o aviso pedindo para marcá-la (a cobrança continua funcionando).

**Produção (só depois de tudo acima)**
- [ ] Configurações › Banco Inter › trocar para **Produção** marcando a confirmação.
- [ ] Enviar as credenciais da integração de **produção** e testar a conexão de novo.

---

## 2. NFS-e (produção restrita)

- [ ] Configurações › Fiscal: CNPJ, inscrição municipal, município, regime e código de serviço preenchidos.
- [ ] Enviar o **certificado A1** (`.pfx`) com a senha → aparece o titular e a validade.
- [ ] Ambiente: **produção restrita (testes)**.
- [ ] Faturamento: emitir a nota de uma fatura paga.
- [ ] Conferir: número da nota, chave de acesso, **Baixar DANFSe (PDF)** e **Baixar XML**.
- [ ] Testar **Cancelar nota…** numa nota de teste.
- [ ] Se aparecer algum aviso de "resposta inesperada", mandar a mensagem: os nomes do retorno da Sefin serão ajustados com base na resposta real.
- [ ] **Leiaute 1.02 (NT 009):** preencher CST, cClassTrib (começa pelo CST), cIndOp e NBS em Configurações › Fiscal, conferindo na tabela oficial "CST e cClassTrib" com a contabilidade. Emitir com competência de outubro/2026 ou depois (o grupo IBS/CBS é obrigatório, E0855).
- [ ] Se vier E0859/E0860 (cIndOp) ou E1000 (calculadora), o CST/cClassTrib escolhido pede (ou não aceita) o cIndOp: ajustar e emitir de novo. Mandar o código do erro.
- [ ] Conferir que a chave devolvida tem letras no fim (série da DPS + 4 caracteres, NT 009 item 2.17) e que Baixar DANFSe e Cancelar funcionam com ela.
- [ ] Produção: a Central segue no leiaute 1.01 (endereço atual). Para passar ao 1.02 (endereço /v2), é preciso confirmar o endereço da API no Swagger da produção (abre só com certificado).

---

## 3. ZapFlow (envio de PDF)

- [ ] Atualizar o ZapFlow (mesmo `git pull`) e reiniciar.
- [ ] WhatsApp conectado **por QR Code** no ZapFlow.
- [ ] Menu da nota › **Enviar pelo ZapFlow** › "Anexar o DANFSe" marcado › **Enviar com PDF** → chega no WhatsApp do cliente de teste
      (use o seu próprio número num cliente de teste).
- [ ] Cobrança de uma fatura com boleto do Inter › **Enviar pelo ZapFlow** com "Anexar o boleto" → chega o PDF do boleto.
- [ ] A conversa do contato no ZapFlow mostra "📎 nome-do-arquivo.pdf" enviada por "Central do Escritório".

---

## 4. Contrato assinado pelo gov.br (gratuito)

A API de assinatura do gov.br é só para órgãos públicos. Por isso o caminho é: a Central gera o PDF, o cliente assina
de graça no **assinador.iti.br** com a conta gov.br (prata ou ouro) e devolve o arquivo pelo link da proposta.
Você confere a assinatura no **validar.iti.gov.br** e clica em "Assinatura conferida". Nada vira "assinado" sozinho.

- [ ] Configurações › **Assinatura eletrônica**: "Assinar contratos por" = **gov.br (gratuito)** (é o padrão). Escrever as cláusulas › **Salvar cláusulas**.
- [ ] Vendas › Oportunidades › **Propostas** › Nova proposta com os seus dados (seu WhatsApp).
- [ ] Abrir o link da mensagem no celular (sem login) › digitar o nome › **Aceito a proposta**.
- [ ] Na proposta: **Gerar contrato (gov.br)** › confirmar → aparece a mensagem com o link. **Ver contrato (PDF)** mostra o texto e as cláusulas.
- [ ] No link (celular): **Baixe o contrato (PDF)** › abrir assinador.iti.br › entrar com a sua conta gov.br › enviar o PDF › assinar › baixar o assinado.
- [ ] No mesmo link: escolher o arquivo assinado › **Enviar contrato assinado** → "Recebemos o contrato assinado".
- [ ] Teste de erro: enviar o PDF **sem** assinar → a página recusa ("não parece um PDF assinado").
- [ ] Na Central: o Painel mostra "Contrato assinado recebido: conferir". Na proposta, o aviso deve dizer "O arquivo é o contrato gerado aqui" (se disser "Atenção", anote: o assinador pode ter regravado o arquivo inteiro; a conferência no validar continua valendo).
- [ ] **Baixe o PDF assinado** › validar.iti.gov.br › a assinatura aparece válida e com o seu nome.
- [ ] Marcar "Conferi no validar.iti.gov.br" › **Assinatura conferida** › **Criar cliente, assinatura e boas-vindas**.
- [ ] Outra proposta: gerar contrato › **Cancelar contrato** › o link deixa de oferecer o PDF. Também testar **Descartar e pedir de novo** depois de um envio.

ZapSign continua disponível como opção paga (Configurações › Assinatura eletrônica › ZapSign); documentação em `docs/zapsign/`.

---

## 5. Satisfação (NPS) pelo ZapFlow

- [ ] Vendas › Relacionamento › **Satisfação** › **Preparar lote** (nada é enviado).
- [ ] Tirar do lote quem não deve receber; num cliente de teste com o seu número, **Enviar pelo ZapFlow** › confirmar.
- [ ] Abrir o link no celular, escolher uma nota baixa (ex.: 3) com comentário → aparece na Satisfação e em **Clientes em risco** (★).

---

## 6. Links pelo site (proposta, contrato e NPS com o PC desligado)

**Preparar**
- [ ] Enviar ao site, na pasta `api/`: `central-links-api.php`, `central-links.php`, `link.php` (do `subir-no-site.zip`) e o `central-config.php` baixado na Central. **Não** trocar `central.php`, `central-guard.php`, `admin.html` nem `.htaccess`.
- [ ] Na Central, Configurações › Integrações › Portal já conectado (o mesmo `central-config.php`).

**Proposta**
- [ ] Criar proposta de teste → a mensagem traz um link `https://SEU-SITE/api/link.php?t=...`.
- [ ] Desligar a Central (ou o PC) e abrir o link no celular → aparece a proposta com o valor e "Aceitar".
- [ ] Aceitar com o nome → aparece "Proposta aceita".
- [ ] Ligar a Central → Propostas › **Buscar agora** → a proposta fica "Aceita: gerar contrato".

**Contrato**
- [ ] Gerar contrato → abrir o mesmo link → passos para assinar no gov.br e botão para baixar.
- [ ] Enviar o PDF assinado pelo link → **Buscar agora** → contrato recebido para você conferir.

**Satisfação**
- [ ] Relacionamento › Satisfação › preparar lote → links do site → responder pelo celular → **Buscar agora** na sincronização.

Se aparecer "O site recusou o token": baixe de novo o `central-config.php` e envie ao site.

---

## 7. Recuperação de acesso e duas etapas

- [ ] Entrar como administrador → a Central pede o QR. Ler com o Google/Microsoft Authenticator e ativar.
- [ ] Baixar e imprimir os 10 códigos de recuperação.
- [ ] Sair e entrar de novo com o código do celular.
- [ ] Sair e entrar usando um código de recuperação no lugar do celular (o código não vale uma segunda vez).
- [ ] Entrada › **Esqueci a senha** com outro código → senha nova funciona.
- [ ] Com a Central fechada, rodar **Redefinir-senha-admin.bat** → senha temporária funciona e pede o celular de novo.
- [ ] Usuários e acessos › Auditoria mostra cada passo acima.

---

## 8. Backup automático criptografado

- [ ] Configurações › Backup › Ajustar: pasta do OneDrive/Google Drive, hora, senha (anotar no papel) → Salvar.
- [ ] **Fazer backup agora** → aparece o `.czbak` na pasta e sobe para a nuvem.
- [ ] Na lista, **Testar** → "conferido: abre com a senha, banco íntegro".
- [ ] Deixar a Central aberta na hora marcada → backup automático do dia aparece.
- [ ] Pendrive: informar a letra (ex.: `E:\Backup Central`), fazer backup com e sem o pendrive conectado (sem ele, só aviso).
- [ ] Restaurar num computador de teste: instalar a Central, Restaurar um backup… com o caminho do arquivo e a senha, fechar e abrir → clientes, ZapFlow e login de volta.
- [ ] Desligar o automático por 3 dias (ou apagar a pasta) → Meu dia mostra "Backup da Central".

---

## 9. Retirada/pró-labore contada uma vez

- [ ] Despesas: lançar o pró-labore na categoria **Retirada/pró-labore** (recorrente).
- [ ] Análises › DRE: a retirada aparece fora das despesas, com "Resultado operacional" e "Resultado após retirada".
- [ ] Análises › Projeção: a linha Retirada mostra o pró-labore; Despesas não o repete.
- [ ] Configurações › Retirada mensal planejada preenchida também → aviso "Retirada informada duas vezes"; a Projeção usa só a de Configurações.

---

## 10. WhatsApp oficial (Meta) com coexistência

Antes: app da Meta como Tech Provider, `config_id` do Login do Facebook para Empresas, cartão no portfólio, modelos de Utilidade aprovados, backup do WhatsApp no celular.

- [ ] Site: enviar `api/whatsapp-webhook.php` e a pasta `whatsapp-cadastro/`. Abrir `https://SITE/whatsapp-cadastro/` → a página carrega sem erro de CSP no console (testa o `.htaccess` da pasta na Hostinger).
- [ ] ZapFlow › Conexões › WhatsApp oficial: preencher App ID, config_id, App Secret, endereço da página de cadastro; **Baixar zapflow-config.php** e enviar para `public_html/api/`.
- [ ] Meta › Webhooks: URL `https://SITE/api/whatsapp-webhook.php` + token → **Verificar e salvar** passa. Assinar `messages`, `smb_message_echoes`, `history`, `smb_app_state_sync`, `account_update`.
- [ ] **Conectar WhatsApp (oficial)** → escanear o QR no app Business → volta "Conectado" e "app WhatsApp Business continua no celular".
- [ ] Mandar mensagem do seu celular pessoal para o número → **Buscar agora** (ou esperar 15 s) → chega no ZapFlow.
- [ ] Responder pelo app no celular do escritório → aparece no ZapFlow como "Celular (WhatsApp Business)".
- [ ] Dentro de 24 h: enviar texto e PDF pela Central → chegam; a ficha mostra "entregue"/"lida".
- [ ] Fora de 24 h sem modelo escolhido → erro claro. Escolher o modelo de Cobrança/Nota, preencher variáveis, enviar → chega como modelo (nota com o PDF no cabeçalho).
- [ ] Status: **Verificar agora** com token errado → "Token inválido"; corrigir → "Conectado".
- [ ] Atualizar a Central pelo zip de atualização → a conexão e os modelos continuam.

---

## 11. Índice de reajuste pelo Banco Central

- [ ] Análises › Reajuste › Índice e mensagem: Índice = IPCA › **Atualizar pelo Banco Central** → mostra IPCA, INPC e IGP-M de 12 meses, o último mês e a data da consulta; o percentual vai para o cálculo.
- [ ] Conferir o IPCA de 12 meses com o divulgado pelo IBGE no mesmo mês (diferença só de arredondamento).
- [ ] Sem internet (desligar o Wi-Fi) → aviso "sem conexão com o Banco Central" e o valor anterior continua.
- [ ] Índice "Contrato" (outro) → a consulta não mexe no percentual digitado.
- [ ] Se o Banco Central recusar (erro 403/304), anotar a mensagem: o site deles tem proteção contra robôs que recusou o servidor de testes na nuvem.

## 12. Contrato pelo gov.br mais fácil para o cliente

- [ ] Gerar contrato (gov.br) de uma proposta aceita e abrir o link no celular → passo a passo em 4 etapas com desenhos.
- [ ] Assinar de verdade em assinador.iti.br seguindo só o passo a passo da tela; anotar se algum texto não bate com o que o assinador mostra.
- [ ] No link: **Tive dificuldade / prefiro assinar de outro jeito** → escolher o motivo, escrever um comentário, **Pedir ajuda ao escritório** → aparece "Recebemos seu pedido". Pedir de novo não duplica.
- [ ] Com o site conectado: **Buscar respostas** → o pedido aparece em Meu dia › Propostas e na proposta (motivo e data).
- [ ] Na proposta: **Já falei com o cliente** → o item sai do Meu dia.
- [ ] Contrato gerado há 2 dias ou mais sem retorno → "Contrato gerado há N dias, sem retorno" e a mensagem vira lembrete. Conferir o texto antes de enviar.
- [ ] Atualizar o site: copiar `site/api/link.php` e `site/api/central-links.php` (só esses dois).

## 13. Atualizador de versão (pacote para Windows)

Primeira vez: instalar a 0.2.0 extraindo o zip por cima (manual, uma vez só). Depois, para cada versão nova:

- [ ] Configurações › Diagnóstico mostra "Versão da Central" com a data do pacote.
- [ ] Backup configurado. Atualizar a Central › escolher o Atualizacao-Central-do-Escritorio.zip › **Atualizar** › **Conferir e preparar** → aviso "preparada e backup feito"; o backup "antes-de-atualizar" aparece na pasta.
- [ ] Enviar um zip qualquer (que não seja o pacote da Central) → recusado com o motivo, nada muda.
- [ ] Fechar a janela e abrir pelo ícone → "Atualizando a Central: X → Y" e "Atualização concluída". Diagnóstico mostra a versão nova e "deu certo".
- [ ] Conferir que clientes, faturas, ZapFlow (conversas e conexão do WhatsApp) e config.env continuam iguais.
- [ ] **Ponto a confirmar no Windows**: a troca renomeia o node.exe e o .exe em uso (o Windows costuma permitir). Se recusar, a Central avisa "Não consegui trocar os arquivos do programa", continua na versão anterior e o Diagnóstico mostra o motivo: anote a mensagem.
- [ ] Teste de volta (opcional, com cópia da pasta): preparar uma versão e, antes de abrir, apagar `dados\atualizacao\nova\app\central\server.js` → ao abrir, volta para a anterior e o Diagnóstico mostra o motivo.

## 14. Pix copia e cola na Cobrança

- [ ] Cobrança › Configurações da cobrança: chave com CNPJ errado → "Erro ao salvar: CNPJ da chave Pix não confere"; nada é gravado.
- [ ] Chave certa (CNPJ com pontos, celular com DDD, e-mail ou aleatória) → grava no formato do Banco Central (ex.: só números; celular +55...).
- [ ] Abrir uma fatura em Cobrança → código aparece com "Confira: chave · valor · nome" e no fim da mensagem.
- [ ] Pagar de verdade R$ 0,01–R$ 1,00 com o app do banco lendo o código (copia e cola) → o app mostra o nome, a cidade e o valor certos.
- [ ] Com o Inter: boleto com Pix gerado → "Copiar Pix do Inter" aparece (código conferido). Se aparecer "Pix do Inter não confere", anotar o motivo.
- [ ] Portal (opcional): enviar `site/api/documentos-br.php` e `site/api/pix-br.php`; nada no site muda até o Portal usar.

## 15. Guias por upload (Obrigações › Guias)

- [ ] Baixar nos portais oficiais 1 DAS (PGDAS-D), 1 DAS do MEI, 1 DARF (Sicalc ou DCTFWeb), 1 guia do FGTS Digital e 1 DAE/guia municipal de clientes cadastrados.
- [ ] Obrigações › Guias › arrastar os PDFs juntos › **Ler guias** → aparece "N guia(s) lida(s) para conferir".
- [ ] Para cada guia, abrir o PDF e conferir cliente, tipo, competência, valor, vencimento e linha digitável. Anotar o que veio em branco ou errado (com o nome do portal): é o que ajustamos no leitor.
- [ ] Guia com Pix (DAS, FGTS): aparece "Pix lido"; na mensagem, o Pix copia e cola. Pagar de teste não é preciso: conferir que o app do banco lê o código.
- [ ] **Confirmar marcadas** → a obrigação do mês aparece como "Guia gerada" no Quadro/Lista.
- [ ] Guia confirmada › **Enviar** → mensagem com valor, vencimento, linha digitável/Pix; com o ZapFlow, "Enviar pelo ZapFlow" anexa o PDF.
- [ ] Mesma guia enviada de novo → "este arquivo já foi enviado". PDF escaneado → avisos e campos em branco.
- [ ] Ficha do cliente › Obrigações › **Enviar guias deste cliente** → a guia já vem com esse cliente; CNPJ de outro cliente gera aviso.
- [ ] No pacote do Windows: o envio das guias e o "Atualizar a Central" funcionam abrindo por http://localhost:3000 (correção da conferência de origem).
- [ ] ZapFlow com a Meta: criar o modelo sugerido `guia_imposto` (Conexões › Modelos) para mandar guias fora da janela de 24 h.

## 16. Obrigações › Governo (caixas postais, controle manual)

- [ ] Obrigações › Governo › Configurar caixas e frequência: na primeira vez o e-CAC vem marcado para todos; marcar DTE SEFAZ-ES e prefeitura de quem tiver; ajustar a frequência (padrão 7 dias) › **Salvar caixas**.
- [ ] Conferir no e-CAC a Caixa Postal de um cliente sem nada novo › **Conferido, nada novo** → "conferida hoje" e a linha sai de "A conferir".
- [ ] Mensagem real (ou de teste) › **Registrar mensagem** com prazo e o PDF/print → aparece em Mensagens e a caixa conta como conferida.
- [ ] Prazo em até 7 dias → aparece no Meu dia (grupo Governo). **Resolvida** → sai do Meu dia; "Todas" mostra o histórico; ⋯ Reabrir/Excluir.
- [ ] Deixar passar a frequência sem conferir → Meu dia mostra "Caixa postal · e-CAC: N cliente(s) sem conferir…".
- [ ] Anexo que não é PDF/PNG/JPG (ex.: .docx renomeado) → recusado com o motivo.

## 17. Vencimentos › certidões e situação fiscal por PDF

- [ ] Baixar a CND federal real de um cliente (Receita/PGFN) › Vencimentos › Enviar certidões › **Ler certidões** → cliente, "CND Federal", emissão e "Válida até" preenchidos. Conferir com o PDF.
- [ ] Repetir com CRF do FGTS (vale a data final de "Validade: … a …"), CNDT, CND estadual (SEFAZ-ES) e municipal. Anotar qualquer campo que não veio.
- [ ] Relatório de situação fiscal do e-CAC → vem sem data, com aviso; escolher "Consultar de novo em" e salvar.
- [ ] Certidão positiva com efeitos de negativa → etiqueta amarela; positiva → vem desmarcada.
- [ ] **Salvar em Vencimentos** → aparece em Certidão (CND/CRF) com o botão PDF. Enviar a próxima CND do mesmo cliente → renova o mesmo item (não duplica).
- [ ] Mesmo PDF duas vezes → "este arquivo já foi enviado". **Descartar marcadas** apaga só o que ainda não foi salvo.

## 18. Obrigações › Fechamento e eventos do Cz

- [ ] Integrações › Sistema Contábil › **Gerar segredo**. Configurar no Cz o webhook `POST /api/webhooks/contabil` com esse segredo (contrato em docs/INTEGRACAO.md §5).
- [ ] Gerar as tarefas do mês (Obrigações › Lista). No Cz, concluir a apuração de um cliente: chega `obrigacao.pronta` e a tarefa mostra **Pronta para transmitir**.
- [ ] Transmitir no portal oficial. O Cz manda `obrigacao.entregue` com o recibo, a tarefa fica **Entregue** e o recibo abre em Detalhes.
- [ ] Guia gerada no Cz (`guia.gerada`) → aparece em Guias › Conferir com o aviso "guia enviada pelo Cz Sistemas". Confirmar.
- [ ] Enviar a guia pelo ZapFlow → "Enviada" na aba Guias. Outra guia: ⋯ › **Marcar como enviada**.
- [ ] Fechamento: o cliente anda de etapa. Sem aviso do Cz, ⋯ › **Marcar lançado/apurado**. Parado há 5 dias ou mais → aparece em **Travados**.
- [ ] Integrações › log de eventos: o PDF não aparece no log (só o tamanho). Evento de obrigação inexistente → erro no log, nada criado.
- [ ] Opcional: o Cz responder `GET /central/andamento` e testar **Sincronizar agora**.


## 19. Documentos › Arquivos recebidos (WhatsApp e Portal)

- [ ] Atualizar o ZapFlow (rotas `/api/central/arquivos`). Do celular de um cliente cadastrado, mandar um PDF de extrato e uma foto de nota pelo WhatsApp (conexão por QR; pela API oficial da Meta os anexos ainda não são guardados).
- [ ] Documentos › Arquivos recebidos › **Buscar no WhatsApp** → os arquivos aparecem com o cliente sugerido pelo telefone. **Abrir** mostra o arquivo.
- [ ] Telefone que não bate com um cliente → aviso amarelo e cliente "escolha". Escolher e confirmar.
- [ ] **Confirmar marcados** → o item do checklist do mês fica recebido. Uma guia em PDF aparece em Obrigações › Guias › Conferir.
- [ ] Buscar de novo → nada repetido. No ZapFlow, o arquivo entregue fica só como registro.
- [ ] Portal: o site mandar `arquivo.recebido` (docs/INTEGRACAO.md §6) → entra na fila sem clicar em Buscar.
- [ ] Cz: `GET /api/v1/cz/pendentes` com a chave da API traz o extrato confirmado. `POST /api/v1/cz/recebidos` → ele não volta mais.
- [ ] **Descartar marcados** apaga o arquivo da fila.

## 20. NF-e dos clientes pela SEFAZ (certificado A1 do cliente)

- [ ] Ficha do cliente › Certificado A1 e NF-e › enviar o .pfx e a senha do cliente → "vale até …". Certificado de outra empresa → recusado.
- [ ] Obrigações › Vencimentos › Ver todos → aparece "Certificado A1 do cliente".
- [ ] Em homologação: **Buscar NF-e na SEFAZ** → anotar o cStat (137 = nada; 138 = achou). Erro de TLS ou de SOAPAction → anotar a mensagem e me mandar.
- [ ] Clicar de novo logo em seguida → "a SEFAZ pede para esperar até …" (nenhuma consulta é feita).
- [ ] Configurações › Fiscal › NF-e dos clientes › marcar a confirmação › **Ligar Produção**. Buscar → as notas do cliente aparecem em Documentos › Arquivos recebidos e o item de notas do mês fica recebido.
- [ ] Cz: `GET /api/v1/cz/pendentes` traz `notas`. `POST /api/v1/cz/recebidos` com `{ "notas": [ids] }` → não voltam mais.
- [ ] ⋯ › Remover certificado → some de Vencimentos e a busca deixa de incluir o cliente.

## 21. Portal do cliente pelo site

- [ ] Enviar ao site os 3 arquivos atualizados (`api/central-links.php`, `api/central-links-api.php`, `api/link.php`). Integrações › Conectar site › testar.
- [ ] Ficha de um cliente de teste › Portal do cliente › **Publicar Portal** › Copiar link. Abrir no celular: "O que fazer" mostra os documentos que faltam.
- [ ] Obrigações › Guias › marcar uma guia confirmada › **Publicar marcadas no Portal**. No celular: Pix copia e cola, código de barras e PDF abrem. Copiar Pix e conferir no app do banco (sem pagar).
- [ ] ⋯ › **Marcar como paga** → no Portal a guia aparece "Paga" e sai de "O que fazer".
- [ ] Adicionar o cartão CNPJ em Documentos da empresa e publicar de novo → aparece em Documentos, com as certidões salvas.
- [ ] Cz manda `resumo.mes` de dois meses → aba "Resumo do mês" com a comparação.
- [ ] No Portal, Enviar documentos (um OFX ou PDF) → na Central, Documentos › Arquivos recebidos › **Buscar no Portal** → entra para conferir já com o cliente.
- [ ] Guia vencendo em até 3 dias → Obrigações › Guias › Avisar vencimento → conferir a mensagem → **Enviar avisos marcados** (ZapFlow). Meu dia deixa de mostrar o item.
- [ ] ⋯ › Trocar link → o link antigo mostra "Link não encontrado". ⋯ › Tirar do ar → o link novo também.

## 22. Pedidos do WhatsApp (autoatendimento em modo sugestão)

- [ ] Atualizar o ZapFlow (rota `/api/central/pedidos`).
- [ ] Do celular de um cliente de teste, mandar "me manda a guia do DAS" e "quais documentos faltam?". Relacionamento › Pedidos do WhatsApp › **Buscar no WhatsApp** → os 2 aparecem com o cliente certo. O Meu dia mostra "Pedidos do WhatsApp".
- [ ] Conferir a sugestão da guia: o valor, o vencimento e o Pix batem com Obrigações › Guias. Editar o texto › **Enviar resposta** › confirmar. A mensagem chega no WhatsApp do cliente.
- [ ] Mandar de um número que não está cadastrado → aparece "cliente não identificado" e a sugestão não traz dado nenhum. ⋯ › escolher o cliente → a sugestão é refeita.
- [ ] ⋯ › Descartar → sai da lista e nada é enviado. Buscar de novo não traz o pedido de volta.
- [ ] Confirmar no ZapFlow que nenhuma resposta saiu sem o clique.
