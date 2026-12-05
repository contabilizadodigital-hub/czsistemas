import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import {
  aprovarOrcamento, criarOrcamento, desativarServico, dispensarOportunidade, iniciarOnboarding, listaOrcamentos, marcarOnboarding,
  onboardingDoCliente, onboardingsAbertos, oportunidades, recusarOrcamento, salvarServico, tabelaDePrecos,
} from "../src/lib/vendas.ts";

function banco() {
  const db = abrirBanco(":memory:");
  const cid = Number(db.prepare("INSERT INTO clientes (nome, telefone) VALUES ('Padaria Sol', '27999990000')").run().lastInsertRowid);
  return { db, cid };
}

test("serviços avulsos: tabela de preços, orçamento e aprovação gera a fatura avulsa", () => {
  const { db, cid } = banco();
  salvarServico(db, { nome: "Alteração contratual", valor_centavos: 80000 });
  salvarServico(db, { nome: "IRPF", valor_centavos: 35000 });
  assert.throws(() => salvarServico(db, { nome: "Sem preço", valor_centavos: 0 }), /preço/);
  const [alt] = tabelaDePrecos(db);
  assert.equal(alt.nome, "Alteração contratual");
  const o1 = criarOrcamento(db, { cliente_id: cid, servico_id: alt.id }, "Ana");        // valor da tabela
  const o2 = criarOrcamento(db, { cliente_id: cid, descricao: "Certidão", valor_centavos: 5000, origem: "zapflow" }, "Ana");
  assert.throws(() => criarOrcamento(db, { cliente_id: cid }, null), /serviço/);
  assert.equal(listaOrcamentos(db, "aberto").length, 2);

  const fid = aprovarOrcamento(db, o1, "2026-12-20", "Ana");
  const f = db.prepare("SELECT cliente_id, assinatura_id, descricao, competencia, valor_centavos, status FROM faturas WHERE id = ?").get(fid) as Record<string, unknown>;
  assert.deepEqual({ ...f }, { cliente_id: cid, assinatura_id: null, descricao: "Alteração contratual", competencia: "2026-12", valor_centavos: 80000, status: "pendente" });
  assert.throws(() => aprovarOrcamento(db, o1, "2026-12-20", "Ana"), /decidido/); // não gera duas faturas
  recusarOrcamento(db, o2, "Ana");
  assert.deepEqual(listaOrcamentos(db).map((o) => o.status).sort(), ["aprovado", "recusado"]);
  // tirar da tabela não apaga o orçamento
  desativarServico(db, alt.id);
  assert.equal(tabelaDePrecos(db).length, 1);
  assert.equal(listaOrcamentos(db).find((o) => o.id === o1)!.descricao, "Alteração contratual");
});

test("onboarding: checklist do cliente novo sem duplicar, marcar e concluir", () => {
  const { db, cid } = banco();
  iniciarOnboarding(db, cid);
  iniciarOnboarding(db, cid);
  const ob = onboardingDoCliente(db, cid);
  assert.equal(ob.itens.length, 5);
  assert.equal(onboardingsAbertos(db).length, 1);
  for (const i of ob.itens) marcarOnboarding(db, i.id, true, "Ana");
  assert.equal(onboardingDoCliente(db, cid).concluido, true);
  assert.equal(onboardingsAbertos(db).length, 0);
  marcarOnboarding(db, ob.itens[0].id, false, "Ana");
  assert.equal(onboardingDoCliente(db, cid).feitos, 4);
});

test("oportunidades: Minhas Finanças, Portal, época do IR e dispensar por X meses", () => {
  const { db, cid } = banco();
  const contabil = (db.prepare("SELECT id FROM sistemas WHERE slug = 'contabil'").get() as { id: number }).id;
  const portal = (db.prepare("SELECT id FROM sistemas WHERE slug = 'portal'").get() as { id: number }).id;
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, ?, 'Mensal', 50000, '2026-01-01')").run(cid, contabil);
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, ?, 'Portal', 5000, '2026-01-01')").run(cid, portal);
  salvarServico(db, { nome: "Declaração de IRPF", valor_centavos: 35000 });
  // dezembro: só o Minhas Finanças (já tem Portal)
  assert.deepEqual(oportunidades(db, "2026-12-05").map((o) => o.tipo), ["minhas-financas"]);
  // março: entra a declaração de IR, com o preço da tabela
  const mar = oportunidades(db, "2027-03-10");
  assert.deepEqual(mar.map((o) => o.tipo), ["minhas-financas", "irpf"]);
  assert.equal(mar[1].valor_centavos, 35000);
  assert.match(mar[0].mensagem, /^Olá, Padaria!/);
  // dispensar por 3 meses: some até 10/06/2027
  assert.equal(dispensarOportunidade(db, mar[0].chave, 3, "2027-03-10", "Ana"), "2027-06-10");
  assert.deepEqual(oportunidades(db, "2027-03-11").map((o) => o.tipo), ["irpf"]);
  assert.equal(oportunidades(db, "2027-06-10").filter((o) => o.tipo === "minhas-financas").length, 1);
});

test("indicação: desconto na próxima fatura em aberto, sem boleto do Inter nem nota", async () => {
  const { aplicarDescontoIndicacao, faturaParaDesconto } = await import("../src/lib/indicacoes.ts");
  const { db, cid } = banco();
  const fat = (venc: string, status = "pendente") => Number(db.prepare("INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento, status) VALUES (?, 1, 'Honorários', ?, 50000, ?, ?)")
    .run(cid, venc.slice(0, 7), venc, status).lastInsertRowid);
  fat("2026-11-10");                 // vencida: não
  const dez = fat("2026-12-10");
  const jan = fat("2027-01-10");
  db.prepare("INSERT INTO inter_cobrancas (fatura_id, ambiente, codigo_solicitacao, seu_numero, situacao, valor_nominal_centavos) VALUES (?, 'sandbox', 'x1', '1', 'A_RECEBER', 50000)").run(dez);
  assert.equal(faturaParaDesconto(db, cid, "2026-12-05")!.id, jan); // dez tem boleto vivo
  assert.throws(() => aplicarDescontoIndicacao(db, cid, 50000, "2026-12-05"), /maior/);
  const r = aplicarDescontoIndicacao(db, cid, 5000, "2026-12-05"); // 500,00 − 50,00
  assert.deepEqual(r, { faturaId: jan, novoValor: 45000 });
  assert.match((db.prepare("SELECT descricao FROM faturas WHERE id = ?").get(jan) as { descricao: string }).descricao, /desconto por indicação/);
});
