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

---

## 3. ZapFlow (envio de PDF)

- [ ] Atualizar o ZapFlow (mesmo `git pull`) e reiniciar.
- [ ] WhatsApp conectado **por QR Code** no ZapFlow.
- [ ] Menu da nota › **Enviar pelo ZapFlow** › "Anexar o DANFSe" marcado › **Enviar com PDF** → chega no WhatsApp do cliente de teste
      (use o seu próprio número num cliente de teste).
- [ ] Cobrança de uma fatura com boleto do Inter › **Enviar pelo ZapFlow** com "Anexar o boleto" → chega o PDF do boleto.
- [ ] A conversa do contato no ZapFlow mostra "📎 nome-do-arquivo.pdf" enviada por "Central do Escritório".
