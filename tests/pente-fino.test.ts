import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { analisar } from "../src/lib/analise-crescimento.ts";
import { rentabilidade } from "../src/lib/analise.ts";
import { nomeEvento } from "../src/lib/eventos.ts";
import { adiarReajuste, listaReajustes } from "../src/lib/reajuste.ts";
import { atividadeRapida } from "../src/lib/risco.ts";
import { hoje, mesAtual, somarMeses } from "../src/lib/util.ts";

test("reajuste: Rentabilidade e Reajuste anual usam a mesma conta, mesmo com duas assinaturas", () => {
  const db = abrirBanco(":memory:");
  const sis = (db.prepare("SELECT id FROM sistemas WHERE area='escritorio' LIMIT 1").get() as { id: number }).id;
  const cli = Number(db.prepare("INSERT INTO clientes (nome) VALUES ('Duas')").run().lastInsertRowid);
  const mes = mesAtual();
  const ass = [[100000, 14], [50000, 14]].map(([v, m]) => {
    const id = Number(db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, ?, 'P', ?, ?)").run(cli, sis, v, `${somarMeses(mes, -m)}-01`).lastInsertRowid);
    for (let i = m; i >= 0; i--) db.prepare("INSERT INTO faturas (cliente_id, sistema_id, assinatura_id, descricao, competencia, valor_centavos, vencimento) VALUES (?, ?, ?, 'P', ?, ?, ?)")
      .run(cli, sis, id, somarMeses(mes, -i), v, `${somarMeses(mes, -i)}-10`);
    return id;
  });
  const ver = () => rentabilidade(db, { valorHoraMeta: 0, indicePct: 10 });
  const lista = listaReajustes(db, hoje(), 10);
  assert.equal(ver().linhas[0].semReajuste!.meses, 14); // antes: valores alternados pareciam "reajuste este mês"
  assert.equal(ver().linhas[0].reajustar, true);
  assert.equal(ver().ganhoReajuste, lista.reduce((t, l) => t + l.sugerido - l.valor, 0));
  adiarReajuste(db, ass[0], somarMeses(mes, 3), null, null);
  assert.equal(ver().ganhoReajuste, 5000, "a adiada sai da conta");
  adiarReajuste(db, ass[1], somarMeses(mes, 3), null, null);
  assert.equal(ver().paraReajustar, 0);
});

const local = { propostasCriadas: 2, propostasAceitas: 1, propostasRecusadas: 0, propostasSemResposta: 0, novos: { clientes: 0, mrr: 0 }, perdidos: { clientes: 0, mrr: 0 }, ticketMedio: 0 };

test("funil: taxa acima de 100% não aparece e o nome diz de onde vem o número", () => {
  const total = { leads: 10, avancaram: 5, fechados: 4, perdidos: 0, cadastrados: 0, receitaMensal: 0, receitaEstimada: 0, gasto: 0 };
  const a = analisar({ snap: null, origem: { canais: [], total, semOrigem: 0 }, local });
  assert.equal(a.funil[4].taxa, 0.2);
  assert.equal(a.funil[5].taxa, null); // 4 fechados para 2 propostas
  assert.equal(a.funil[5].rot, "Fechados no ZapFlow");
  assert.ok(a.alertas.some((x) => x.titulo === "Fechou no ZapFlow, mas sem contrato aqui" && x.href === "/oportunidades/fechados"));
  assert.equal(analisar({ snap: null, origem: null, local }).funil[5].rot, "Propostas aceitas");
});

test("risco: sem ZapFlow a leitura rápida não trava a tela", async () => {
  const t = Date.now();
  assert.equal(await atividadeRapida(abrirBanco(":memory:")), null);
  assert.ok(Date.now() - t < 1000);
});

test("registro de eventos: nomes em português, sem perder código desconhecido", () => {
  assert.equal(nomeEvento("fatura.paga"), "Fatura paga");
  assert.equal(nomeEvento("algo_novo.teste"), "Algo novo teste");
});
