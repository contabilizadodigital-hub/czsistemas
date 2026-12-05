import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { diasAte, faixaDe, incluirVencimento, listaVencimentos, removerVencimento, renovarVencimento } from "../src/lib/vencimentos.ts";

test("vencimentos: faixas de 30, 15 e 7 dias e vencidos", () => {
  assert.equal(diasAte("2026-12-12", "2026-12-05"), 7);
  assert.equal(faixaDe(-1), "vencido");
  assert.equal(faixaDe(0), 7);
  assert.equal(faixaDe(7), 7);
  assert.equal(faixaDe(8), 15);
  assert.equal(faixaDe(30), 30);
  assert.equal(faixaDe(31), null);
});

test("vencimentos: cadastro, certificado do escritório, reajuste, renovar e remover", () => {
  const db = abrirBanco(":memory:");
  const cid = Number(db.prepare("INSERT INTO clientes (nome) VALUES ('Padaria')").run().lastInsertRowid);
  // assinatura desde jan/2026: completa 12 meses em jan/2027
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, 1, 'Mensal', 50000, '2026-01-10')").run(cid);
  const v = incluirVencimento(db, { cliente_id: cid, tipo: "procuracao", descricao: "Procuração e-CAC", orgao: "Receita Federal", vence_em: "2026-12-15" }, "Ana");
  incluirVencimento(db, { cliente_id: null, tipo: "alvara", descricao: "Alvará do escritório", vence_em: "2027-06-30" }, "Ana");
  db.prepare("INSERT INTO nfse_certificado (id, pfx_cifrado, senha_cifrada, valido_ate) VALUES (1, x'00', x'00', '2026-12-01T23:59:59Z')").run();
  assert.throws(() => incluirVencimento(db, { cliente_id: null, tipo: "outro", descricao: "", vence_em: "2027-01-01" }, null), /descrição/);

  const l = listaVencimentos(db, "2026-12-05");
  assert.deepEqual(l.map((x) => [x.chave, x.dias, x.faixa]), [
    ["nfse-cert", -4, "vencido"],
    [`v${v}`, 10, 15],
    ["r1", 27, 30],          // 01/01/2027
    ["v2", 207, null],
  ]);
  assert.equal(l[2].tipo, "contrato");
  // só os próximos 30 dias e filtro por tipo
  assert.equal(listaVencimentos(db, "2026-12-05", { dias: 30 }).length, 3);
  assert.deepEqual(listaVencimentos(db, "2026-12-05", { tipo: "procuracao" }).map((x) => x.id), [v]);

  renovarVencimento(db, v, "2027-12-15", "Ana");
  const r = db.prepare("SELECT vence_em, renovado_por FROM vencimentos WHERE id = ?").get(v) as { vence_em: string; renovado_por: string };
  assert.deepEqual({ ...r }, { vence_em: "2027-12-15", renovado_por: "Ana" });
  assert.throws(() => renovarVencimento(db, v, "15/12/2027", null), /data/);
  removerVencimento(db, v);
  assert.equal(listaVencimentos(db, "2026-12-05", { tipo: "procuracao" }).length, 0);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM vencimentos").get() as { n: number }).n, 2); // não apaga
});
