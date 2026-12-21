# Auditoria do CZ Central do Escritório — 21/12/2026

Etapa 1 do item 17: **só auditoria**. Nenhum código, banco, configuração, certificado ou documento fiscal foi alterado.
Versão auditada: `main` em `b55d0a8` (pacote 0.2.0).

Legenda das colunas:
- **Analisado**: li o código.
- **Testado**: tem teste automático passando e/ou E2E local com servidores falsos.
- **Homologado**: confirmado com o serviço real. Só marco quando você confirmou.

---

## 1. Estado técnico

| Item | Situação |
|---|---|
| Stack | Next.js 15.5.9, React 19.1.1, Node 22 (`node:sqlite`). ZapFlow em Express + SQLite. Site e Portal em PHP/MySQL |
| Código | 193 arquivos TS/TSX, 43 telas, 26 rotas de API, 55 módulos em `src/lib` (~11,6 mil linhas) |
| Banco | Migrações 001 a 022, todas com `desce` (reversíveis) |
| Testes | 176 testes: **175 passam e 1 falha** (R10, falha no teste e não no sistema) |
| Tipos | `tsc --noEmit` sem erros |
| Segredos no git | Nenhum encontrado nos 347 commits (busquei chaves, tokens, JWT, Meta, AWS e chave privada). `.pfx`, `.p12`, `.db`, `config.env` e `.chave-nfse` estão fora do repositório |

---

## 2. Inventário por módulo

| Módulo | Classificação | Analisado | Testado | Homologado |
|---|---|---|---|---|
| Painel / Meu dia / Vencimentos | Existente não validado | sim | sim | não |
| Clientes / ficha / cadastro | Existente não validado | sim | sim | não |
| Obrigações + Guias (leitura de PDF) | Existente não validado | sim | sim | não |
| Documentos do mês | Existente não validado | sim | sim | não |
| Fechamento do mês | Parcial (R6) | sim | sim | não |
| Faturamento / assinaturas | Existente não validado | sim | sim | não |
| **Emissão NFS-e (leiaute 1.01, produção)** | **Funcionando, com emissões reais relatadas por você** | sim | sim | parcial: você relatou notas emitidas |
| Emissão NFS-e (leiaute 1.02, produção restrita) | Existente não validado | sim | sim (XSD oficial) | não |
| NF-e distribuição (SEFAZ) | Existente não validado | sim | sim | não |
| Cobrança Banco Inter (boleto/Pix) | Existente não validado | sim | sim (servidor falso) | não (falta o sandbox) |
| Pix estático | Existente não validado | sim | sim | não |
| Conciliação bancária | Existente não validado | sim | E2E | não |
| **Despesas (vindas do Portal)** | **Com problema (R1)** | sim | sim | não |
| Análises (DRE, projeção, reajuste, rentabilidade) | Parcial: depende das despesas (R1) | sim | sim | não |
| **Sincronização com o Portal** | **Com problema (R1 a R5)** | sim | sim | não |
| Propostas / contrato ZapSign | Existente não validado (R10) | sim | 1 teste falha | não |
| Relacionamento (risco, NPS, indicações) | Existente não validado | sim | sim | não |
| Pedidos do WhatsApp | Existente não validado | sim | sim | não |
| ZapFlow / Meta Cloud | Existente não validado | sim | scripts | não |
| Links públicos (aceite, contrato, notas) | Parcial: falta subir os arquivos do site | sim | sim | não |
| Certidões (leitura de PDF) | Existente não validado | sim | sim | não |
| Índices BCB | Existente não validado | sim | sim | não |
| gov.br | Existente não validado | sim | sim | não |
| Backup criptografado + teste + restauração | Existente não validado | sim | sim | não (restauração real no Windows) |
| Atualizador (com volta automática) | Existente não validado | sim | E2E simulado | não (Windows real) |
| Usuários, 2 etapas, limite de tentativas | Existente não validado | sim | sim | não |
| API v1 | Existente não validado | sim | sim | não |
| Painel do site (PHP) | Existente não validado | sim | `php -l` | não |
| Módulos ausentes | Nenhum dos itens do §8 falta por completo | — | — | — |

Nada é classificado como "Funcionando e validado" porque nenhum módulo foi homologado com o serviço real nesta auditoria. A NFS-e 1.01 é a única exceção parcial, pelas emissões que você relatou.

---

## 3. Mapa de dependências

```
Portal (PHP/MySQL) ──GET /central/*──▶ Central (Next + SQLite) ◀──webhook── Cz Sistemas
   site/api/central.php                 integracoes.ts → faturas, despesas, assinaturas, clientes
                                         │
                                         ├─▶ Análises, Painel, Cobrança, Risco (leem faturas/despesas)
                                         ├─▶ NFS-e (faturas → DPS → Sefin Nacional) ── certificado A1 (.chave-nfse)
                                         ├─▶ Inter (boleto/Pix) ── certificado e credenciais no config.env
                                         ├─▶ ZapFlow (127.0.0.1) ── envio de mensagens e pedidos
                                         ├─▶ Site (links públicos): envia por central-links-api.php e busca as respostas
                                         └─▶ Backup → pasta local + pendrive; o Atualizador usa o backup
```

Ponto crítico: **faturas e despesas vêm do Portal**. Um erro no Portal se espalha para o Painel, as Análises, a Cobrança e a fila de notas.

---

## 4. Matriz de riscos (§7.1 e outros)

| # | Gravidade | Onde | Problema | Efeito |
|---|---|---|---|---|
| R1 | **Alta** | `site/api/central.php:139` | Toda despesa de mês passado ou atual é enviada como **paga**, com `pago_em` no dia 1 da competência | Lucro, DRE e margem saem errados; despesa em aberto some da tela |
| R2 | Média | `site/api/central.php:124` | Mensalidade paga sem registro de pagamento recebe `pago_em` igual ao vencimento | Data de recebimento inventada, que afeta o atraso médio e a conciliação |
| R3 | Média | `central.php:122` e `integracoes.ts:87` | Só existem os status pendente e paga. Cancelada, estornada e dispensada no Portal viram **pendente**, e um status desconhecido também vira pendente sem aviso | Cobrança indevida; fatura cancelada pode entrar na fila de notas |
| R4 | Média | `integracoes.ts:88,124` e `central.php:116` | A competência é cortada (`slice(0,7)`) sem validar o formato AAAA-MM | Competência inválida grava sem erro |
| R5 | Baixa | `integracoes.ts:152,162` | O evento `fatura.paga` ou `despesa.paga` sem data usa **hoje** | Data de pagamento inferida |
| R6 | Baixa | `fechamento.ts:252` | "Lançado" e "Apurado" aparecem como pendentes até para cliente que só tem documento anual | Fechamento mostra pendência falsa |
| R7 | **Alta (prazo)** | NFS-e | A produção usa o leiaute 1.01. O 1.02 só foi validado com o XSD oficial em produção restrita. O endereço de produção do 1.02 não está confirmado | Quando a Receita exigir o 1.02, a emissão para |
| R8 | Média | `atualizacao.ts` | A versão nova aplica as migrações ao abrir, depois do seu clique em atualizar e de um backup automático. Não mostra antes **quais** migrações vão rodar | §4 pede autorização expressa |
| R9 | Média | `migracoes.ts` | "Desfazer" uma migração usa DROP TABLE ou DROP COLUMN, o que apaga o que foi gravado depois | Só uso manual, com backup antes |
| R10 | Baixa | `tests/propostas.test.ts:229` | O teste depende da data de hoje: a proposta vale até 20/12 e falha desde 21/12 | Teste vermelho sem defeito no sistema |
| R11 | Média | site | `api/link.php` e `central-links*.php` ainda não foram enviados ao site | Links públicos e a proteção contra iframe não estão no ar |

Conferidos **sem problema**:
- **CNPJ do escritório**: está só em Configurações › Fiscal, sem valor fixo no código.
- **Documentos**: só gera pendência para o cliente que tem tipos marcados; não marca todo cliente sem envio.
- **NFS-e**:
  - nada é emitido sozinho; a fila "Notas para emitir" só sugere;
  - a numeração é reservada de forma atômica;
  - a nota só fica "emitida" depois da resposta 201 da Sefin ou de uma consulta que confirme;
  - um segundo clique é bloqueado;
  - nada apaga XML autorizado (`COALESCE`).
- **Tokens e segredos**:
  - nenhum `NEXT_PUBLIC`;
  - nenhum componente de tela recebe token;
  - nenhum log com senha, certificado ou chave.
- **Pacote de atualização**: recusa `dados/`, `*.db`, `config.env` e `.chave-nfse`.

---

## 5. Plano técnico proposto (aguarda sua aprovação)

| Etapa | O que | Toca em | Impacto |
|---|---|---|---|
| E1 | Corrigir o teste dependente de data (R10) | Só o teste | Nenhum |
| E2 | Portal: despesa só "paga" com registro de pagamento (R1); sem `pago_em` inventado (R2); validar a competência (R4) | `site/api/central.php` (você sobe no site) | Na próxima sincronização, as despesas sem pagamento registrado voltam para "a pagar". **Isso muda números já vistos.** Backup antes |
| E3 | Status completos (R3): nova coluna `status_origem` (pendente, paga, cancelada, estornada, dispensada, sem informação) **sem mexer no CHECK atual**. Status desconhecido passa a ficar como "sem informação", com aviso | Migração 023, só ADD COLUMN, reversível | Não reconstrói a tabela de faturas. Fatura estornada ou dispensada sai da cobrança e da fila de notas |
| E4 | Data de pagamento nunca inferida (R5): sem data, o evento fica registrado como erro | `integracoes.ts` | O sistema que envia o evento precisa mandar a data |
| E5 | Atualizador lista as migrações e pede sua confirmação antes de aplicar (R8) | Tela de Diagnóstico | Um clique a mais |
| E6 | Fechamento respeita a periodicidade (R6) | `fechamento.ts` | Só a exibição |
| E7 | Modelo visual (menu, cores, Painel, Clientes, Financeiro, Emissão em etapas) | Protótipo à parte | Nada no sistema até você aprovar |
| E8 | NFS-e 1.02 em produção (R7) | Fiscal | **Só depois que você confirmar o endereço e a data** na documentação oficial |

Cada etapa: um ramo próprio, com testes e sem publicar ou juntar ao main sem a sua aprovação.

---

## 6. Menu atual × proposto (resumo; o modelo visual vem na E7)

| Atual | Proposto (seu §10) | Observação |
|---|---|---|
| Painel | Visão geral | Igual |
| Gestão › Clientes | Clientes | Sobe para o topo |
| Escritório (Obrigações, Documentos) | Operacional | Renomear |
| — (NFS-e dentro de Faturamento e Configurações) | Fiscal | **Grupo novo: preciso da sua aprovação** |
| Financeiro (5 itens) | Financeiro | Igual |
| Vendas › Oportunidades | Comercial | Renomear |
| Vendas › Relacionamento | Relacionamento | Sobe de nível |
| Vendas › Marketing | Marketing | Só com o site ou o ZapFlow ligado |
| — (dentro de Configurações) | Integrações | **Item novo: preciso da sua aprovação** |
| Gestão › Configurações | Administração | Renomear |

O menu já recolhe por grupo. As cores já existem (verde, amarelo, vermelho e azul). Faltam o **cinza para inativo** e trocar o azul atual, que é arroxeado (#818cf8), por um azul de informação.

---

## 7. Pendências de homologação (só você consegue)

1. Inter: sandbox, depois produção, com a sua confirmação.
2. NFS-e: emitir em produção restrita com o 1.02 e confirmar o endereço da produção 1.02.
3. NFS-e ADN: o texto do Swagger (só abre com o certificado).
4. SEFAZ NF-e: distribuição em homologação.
5. ZapFlow e Meta: número real.
6. Portal: sincronização real, depois da E2.
7. Site: subir `api/link.php` e `central-links*.php`.
8. Atualizador e restauração do backup no Windows real.
9. Índices BCB e gov.br no seu PC.
10. Decidir a validação de IE.
