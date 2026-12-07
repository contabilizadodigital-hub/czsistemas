import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { gravarConfig } from "../src/lib/config.ts";
import { importarExtrato } from "../src/lib/conciliacao.ts";
import {
  cenariosDaProjecao, dreComparativo, inadimplencia, premissasDoHistorico, projetarCaixa, retiradaPossivel, saldoDeHoje, type PremissasProjecao,
} from "../src/lib/projecao.ts";

const zero: PremissasProjecao = { meses: 3, saldoInicial: 0, crescimento: 0, churn: 0, inadimplencia: 0, reajusteDespesas: 0, imposto: 0, retirada: 0, inicio: "2026-12" };

function banco() {
  const db = abrirBanco(":memory:");
  const cid = Number(db.prepare("INSERT INTO clientes (nome) VALUES ('Cliente')").run().lastInsertRowid);
  const ass = (valor: number, inicio: string, extra = "") =>
    Number(db.prepare(`INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio${extra ? ", status, fim" : ""}) VALUES (?, 1, 'P', ?, ?${extra ? `, ${extra}` : ""})`)
      .run(cid, valor, inicio).lastInsertRowid);
  const fatura = (a: number | null, comp: string, valor: number, venc: string, status = "pendente", pago: string | null = null) =>
    db.prepare(`INSERT INTO faturas (cliente_id, sistema_id, assinatura_id, descricao, competencia, valor_centavos, vencimento, status, pago_em) VALUES (?, 1, ?, 'Honorários', ?, ?, ?, ?, ?)`)
      .run(cid, a, comp, valor, venc, status, pago);
  return { db, cid, ass, fatura };
}

test("projeção: mês atual completo (assinatura sem fatura entra como prevista) e cascata", () => {
  const { db, ass, fatura } = banco();
  const a1 = ass(100000, "2026-01-01");
  ass(50000, "2026-01-01"); // sem fatura gerada em dez
  fatura(a1, "2026-12", 100000, "2026-12-10"); // gerada e em aberto
  fatura(a1, "2026-11", 100000, "2026-11-10", "paga", "2026-11-10"); // paga: já está no saldo, não entra
  db.prepare("INSERT INTO despesas_recorrentes (categoria, descricao, valor_centavos, inicio) VALUES ('Infraestrutura','VPS',40000,'2026-01-01')").run();
  db.prepare("INSERT INTO despesas_recorrentes (categoria, descricao, valor_centavos, inicio) VALUES ('Impostos','DAS',9000,'2026-01-01')").run();

  const l = projetarCaixa(db, { ...zero, inadimplencia: 10, imposto: 6, retirada: 20000, saldoInicial: 100000 });
  const d = l[0];
  assert.equal(d.recorrentes, 100000);
  assert.equal(d.previstasSemFatura, 50000);
  assert.equal(d.qtdSemFatura, 1);
  assert.equal(d.honorarios, 150000);
  assert.equal(d.inadimplencia, 15000); // 10% de 1.500,00
  assert.equal(d.imposto, 9000);        // 6% de 1.500,00
  assert.equal(d.despesas, 40000);      // VPS; o DAS (categoria Impostos) sai porque o imposto vem da alíquota
  assert.equal(d.resultado, 150000 - 15000 - 9000 - 40000 - 20000); // 66.000
  assert.equal(d.saldo, 100000 + 66000);
  // jan/27: as duas assinaturas pelo modelo
  assert.equal(l[1].honorarios, 150000);
  // sem alíquota, a despesa de Impostos volta a contar
  assert.equal(projetarCaixa(db, zero)[0].despesas, 49000);
});

test("projeção: lançamentos anuais entram no mês certo e o real substitui o previsto", () => {
  const { db } = banco();
  db.prepare("INSERT INTO lancamentos_anuais (tipo, descricao, categoria, mes, valor_centavos) VALUES ('despesa','Anuidade CRC','Outros',1,60000)").run();
  db.prepare("INSERT INTO lancamentos_anuais (tipo, descricao, categoria, mes, valor_centavos) VALUES ('receita','13º honorário',NULL,12,80000)").run();
  const l = projetarCaixa(db, zero);
  assert.equal(l[0].receitasAnuais, 80000); // dezembro
  assert.equal(l[1].despesasAnuais, 60000); // janeiro
  assert.equal(l[2].despesasAnuais, 0);
  // a anuidade foi lançada de verdade em jan/27: o previsto sai
  db.prepare("INSERT INTO despesas (categoria, descricao, competencia, valor_centavos, vencimento) VALUES ('Outros','anuidade crc','2027-01',61000,'2027-01-31')").run();
  const l2 = projetarCaixa(db, zero);
  assert.equal(l2[1].despesasAnuais, 0);
  assert.equal(l2[1].despesas, 61000); // a real, a pagar
});

test("projeção: retirada possível respeita a reserva em todos os meses", () => {
  const { db, ass } = banco();
  ass(100000, "2026-01-01");
  db.prepare("INSERT INTO despesas_recorrentes (categoria, descricao, valor_centavos, inicio) VALUES ('Infraestrutura','VPS',40000,'2026-01-01')").run();
  const sem = projetarCaixa(db, { ...zero, meses: 4, saldoInicial: 50000 });
  // saldo sem retirada: 1.100 · 1.700 · 2.300 · 2.900 (resultado 600/mês)
  assert.deepEqual(sem.map((x) => x.saldo), [110000, 170000, 230000, 290000]);
  // reserva 1.200: limite = min((1.100−1.200)/1, …) < 0 → 0
  assert.equal(retiradaPossivel(sem, 120000), 0);
  // reserva 500: min(600/1, 1.200/2, 1.800/3, 2.400/4) = 600
  const r = retiradaPossivel(sem, 50000);
  assert.equal(r, 60000);
  const com = projetarCaixa(db, { ...zero, meses: 4, saldoInicial: 50000, retirada: r });
  assert.ok(com.every((x) => x.saldo >= 50000));
});

test("projeção: crescimento, cancelamento e inadimplência saem do histórico real", () => {
  const { db, ass, fatura } = banco();
  ass(100000, "2026-01-15");                              // base desde jan
  ass(10000, "2026-06-10");                               // nova em jun
  ass(20000, "2026-03-01", "'cancelada', '2026-09-30'");  // cancelada em set
  const h = premissasDoHistorico(db, 12, "2026-12");
  // meses com movimento: jan..nov = 11 (jan conta pela assinatura nova)
  assert.equal(h.meses, 11);
  // MRR no começo de cada mês: jan 0 · fev 1.000 · mar 1.000 · abr–jun 1.200 · jul–set 1.300 · out–nov 1.100
  // base = 0+1000+1000+1200*3+1300*3+1100*2 = 11.700; novos = 1.000+200+100 = 1.300; saídas = 200
  assert.equal(h.crescimento, Math.round((130000 / 1170000) * 1000) / 10);
  assert.equal(h.churn, Math.round((20000 / 1170000) * 1000) / 10);
  // inadimplência (6 meses, vencida há mais de 5 dias)
  fatura(null, "2026-10", 30000, "2026-10-10");               // atrasada
  fatura(null, "2026-11", 70000, "2026-11-10", "paga", "2026-11-10");
  assert.equal(Math.round(inadimplencia(db, "2026-12-05")), 30);
  // Base vem do histórico; pessimista/otimista variam 50% em torno dele
  const c = cenariosDaProjecao(db);
  assert.equal(c.fonte.modo, "historico");
  assert.equal(c.cenarios.pessimista.churn, Math.round(c.cenarios.base.churn * 1.5 * 10) / 10);
  gravarConfig(db, "projecao_modo", "manual");
  assert.equal(cenariosDaProjecao(db).fonte.modo, "manual");
});

test("projeção: saldo de hoje usa o banco (extrato com saldo ou Inter) e mostra a diferença", () => {
  const { db, fatura } = banco();
  fatura(null, "2026-11", 100000, "2026-11-10", "paga", "2026-11-10");
  assert.deepEqual({ ...saldoDeHoje(db), banco: null }, { central: 100000, banco: null, valor: 100000, diferenca: 0 });
  importarExtrato(db, "dez.ofx", `OFXHEADER:100\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><ACCTID>123</BANKACCTFROM><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261202<TRNAMT>50.00<FITID>1<NAME>PIX</STMTTRN></BANKTRANLIST>
<LEDGERBAL><BALAMT>1234.56<DTASOF>20261203</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`, null);
  let s = saldoDeHoje(db);
  assert.equal(s.banco?.fonte, "extrato");
  assert.equal(s.valor, 123456);
  assert.equal(s.diferenca, 23456);
  gravarConfig(db, "saldo_inter", { valor_centavos: 200000, consultado_em: "2026-12-05T10:00:00.000Z", data_referencia: null });
  s = saldoDeHoje(db);
  assert.equal(s.banco?.fonte, "inter"); // mais recente
  assert.equal(s.valor, 200000);
  // CSV com coluna Saldo: pega a linha mais recente
  importarExtrato(db, "jan.csv", "Data;Histórico;Valor;Saldo\n05/01/2027;PIX;10,00;3.000,00\n06/01/2027;TARIFA;-5,00;2.995,00\n", null);
  assert.equal(saldoDeHoje(db).valor, 299500);
});

test("DRE: caixa pelo dia do pagamento, competência pelo mês de referência, com anterior e média de 3 meses", () => {
  const { db, ass, fatura } = banco();
  const a = ass(100000, "2026-01-01");
  fatura(a, "2026-11", 100000, "2026-11-10", "paga", "2026-12-02"); // competência nov, caixa dez
  fatura(null, "2026-12", 30000, "2026-12-15");                      // avulsa em aberto
  db.prepare("INSERT INTO despesas (categoria, descricao, competencia, valor_centavos, vencimento, status, pago_em) VALUES ('Pessoal','Pró-labore','2026-12',50000,'2026-12-05','paga','2026-12-05')").run();
  const caixa = dreComparativo(db, "2026-12", "caixa");
  assert.equal(caixa.atual.honorarios, 100000);
  assert.equal(caixa.atual.avulsos, 0);
  assert.equal(caixa.atual.categorias.Pessoal, 50000);
  assert.equal(caixa.atual.resultado, 50000);
  const comp = dreComparativo(db, "2026-12", "competencia");
  assert.equal(comp.atual.honorarios, 0);
  assert.equal(comp.atual.avulsos, 30000);
  assert.equal(comp.anterior.honorarios, 100000);
  assert.equal(comp.media.honorarios, Math.round(100000 / 3));
});

test("retirada/pró-labore: fora das despesas, conta uma vez só e DRE mostra operacional e após retirada", async () => {
  const { resumoProjecao, despesaFixaMensal, dreDoMes } = await import("../src/lib/projecao.ts");
  const { db, ass, fatura } = banco();
  ass(1000000, "2026-01-01");
  db.prepare("INSERT INTO despesas_recorrentes (categoria, descricao, valor_centavos, inicio) VALUES ('Infraestrutura','VPS',100000,'2026-01-01')").run();
  db.prepare("INSERT INTO despesas_recorrentes (categoria, descricao, valor_centavos, inicio) VALUES ('Retirada/pró-labore','Pró-labore',300000,'2026-01-01')").run();
  // só lançada como despesa: vai para a linha Retirada, não para Despesas
  let l = projetarCaixa(db, { ...zero, meses: 2 });
  assert.deepEqual(l.map((x) => [x.despesas, x.retirada, x.resultado]), [[100000, 300000, 600000], [100000, 300000, 600000]]);
  // também planejada: usa só a planejada (não desconta duas vezes)
  l = projetarCaixa(db, { ...zero, meses: 2, retirada: 500000 });
  assert.deepEqual(l.map((x) => [x.despesas, x.retirada, x.resultado]), [[100000, 500000, 400000], [100000, 500000, 400000]]);
  assert.equal(despesaFixaMensal(db, "2026-12"), 100000); // reserva não conta a retirada
  gravarConfig(db, "retirada_mensal", 500000);
  const r = resumoProjecao(db);
  assert.deepEqual(r.retiradaDupla, { planejada: 500000, lancada: 300000 });
  assert.ok(r.linhas.every((x) => x.retirada === 500000));
  gravarConfig(db, "retirada_mensal", 0);
  assert.equal(resumoProjecao(db).retiradaDupla, null);
  // DRE (caixa): receita 10.000, despesas 1.000, retirada 3.000
  fatura(null, "2026-11", 1000000, "2026-11-10", "paga", "2026-11-10");
  db.prepare("INSERT INTO despesas (categoria, descricao, competencia, valor_centavos, vencimento, status, pago_em) VALUES ('Infraestrutura','VPS','2026-11',100000,'2026-11-05','paga','2026-11-05')").run();
  db.prepare("INSERT INTO despesas (categoria, descricao, competencia, valor_centavos, vencimento, status, pago_em) VALUES ('Retirada/pró-labore','Pró-labore','2026-11',300000,'2026-11-05','paga','2026-11-05')").run();
  const d = dreDoMes(db, "2026-11", "caixa");
  assert.deepEqual([d.receita, d.despesas, d.resultado, d.retirada, d.aposRetirada], [1000000, 100000, 900000, 300000, 600000]);
  assert.equal(d.categorias["Retirada/pró-labore"], undefined);
});
