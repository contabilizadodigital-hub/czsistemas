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

test("meu dia: obrigações vencendo, documentos atrasados e vencimentos", async () => {
  const { itensMeuDia } = await import("../src/lib/meu-dia.ts");
  const db = abrirBanco(":memory:");
  const cid = Number(db.prepare("INSERT INTO clientes (nome) VALUES ('Padaria')").run().lastInsertRowid);
  const tipo = (db.prepare("SELECT id FROM obrigacoes_tipos WHERE sigla = 'PGDAS-D'").get() as { id: number }).id;
  let n = 0;
  const ob = (prazo: string, status = "pendente") => db.prepare("INSERT INTO obrigacoes (cliente_id, tipo_id, competencia, prazo, status) VALUES (?, ?, ?, ?, ?)").run(cid, tipo, `2026-0${++n}`, prazo, status);
  ob("2026-12-03");               // atrasada
  ob("2026-12-08");               // vence em 3 dias: entra
  ob("2026-12-09");               // 4 dias: fora
  ob("2026-12-01", "concluida");  // feita: fora
  const dt = (db.prepare("SELECT id FROM documentos_tipos ORDER BY id LIMIT 1").get() as { id: number }).id;
  db.prepare("INSERT INTO documentos_itens (cliente_id, tipo_id, mes, referencia, status) VALUES (?, ?, '2026-12', '2026-11', 'pendente')").run(cid, dt);
  const { gravarConfig } = await import("../src/lib/config.ts");
  gravarConfig(db, "documentos_prazo_dia", 4); // prazo dia 4: no dia 5 já está atrasado
  incluirVencimento(db, { cliente_id: cid, tipo: "certificado", descricao: "e-CNPJ A1", vence_em: "2026-12-20" }, null);
  const l = itensMeuDia(db, "2026-12-05");
  assert.deepEqual(l.map((x) => [x.grupo, x.urgencia]), [["Obrigações", -2], ["Obrigações", 3], ["Documentos", -1], ["Vencimentos", 15], ["Backup", -1]]);
  assert.equal(l.at(-1)!.motivo, "Backup automático desligado.");
  assert.equal(l[0].motivo, "atrasada há 2 dia(s)");
  // no dia do prazo dos documentos, ninguém está atrasado ainda
  assert.equal(itensMeuDia(db, "2026-12-04").filter((x) => x.grupo === "Documentos").length, 0);
});

test("resumo do Meu dia: só contagens por assunto e o link", async () => {
  const { resumoMeuDia } = await import("../src/lib/meu-dia.ts");
  assert.equal(resumoMeuDia([{ grupo: "Cobrança" }, { grupo: "Obrigações" }, { grupo: "Cobrança" }], "06/12/2026", "http://central.test/"),
    "Meu dia · 06/12/2026\n• Cobrança: 2\n• Obrigações: 1\nAbrir: http://central.test/");
  assert.equal(resumoMeuDia([], "06/12/2026", "http://central.test/"), "Meu dia · 06/12/2026\nNada para hoje.\nhttp://central.test/");
});
