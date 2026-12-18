import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { gravarConfig } from "../src/lib/config.ts";
import {
  alertasGoverno, anexoDaMensagem, caixas, definirCaixas, excluirMensagem, frequencias, marcarConferido, mensagens, reabrirMensagem,
  registrarMensagem, resolverMensagem, tipoDoAnexo,
} from "../src/lib/governo.ts";
import { itensMeuDia } from "../src/lib/meu-dia.ts";
import { MIGRACOES_REVERSIVEIS, aplicarMigracoes, desfazerMigracao } from "../src/lib/migracoes.ts";

const HOJE = "2026-12-18";
function preparar() {
  const db = abrirBanco(":memory:");
  const a = Number(db.prepare(`INSERT INTO clientes (nome) VALUES ('Padaria')`).run().lastInsertRowid);
  const b = Number(db.prepare(`INSERT INTO clientes (nome) VALUES ('Oficina')`).run().lastInsertRowid);
  return { db, a, b };
}

test("governo: caixas por cliente, frequência e conferido", () => {
  const { db, a, b } = preparar();
  definirCaixas(db, [a, b], [`${a}:ecac`, `${a}:dte_es`, `${b}:ecac`]);
  assert.equal(caixas(db, HOJE).length, 3);
  assert.ok(caixas(db, HOJE).every((c) => c.atrasada && c.dias === null)); // nunca conferidas
  assert.equal(marcarConferido(db, a, "ecac", "ana", "2026-12-15"), true);
  assert.equal(marcarConferido(db, b, "prefeitura", "ana", HOJE), false); // caixa desligada
  const ca = caixas(db, HOJE).find((c) => c.cliente_id === a && c.orgao === "ecac")!;
  assert.deepEqual([ca.dias, ca.atrasada, ca.ultima_por], [3, false, "ana"]);
  assert.equal(caixas(db, "2026-12-22").find((c) => c.cliente_id === a && c.orgao === "ecac")!.atrasada, true); // 7 dias
  gravarConfig(db, "governo_frequencia", { ecac: 2, dte_es: 500, prefeitura: 7 });
  assert.deepEqual(frequencias(db), { ecac: 2, dte_es: 7, prefeitura: 7 });
  assert.equal(caixas(db, HOJE).find((c) => c.cliente_id === a && c.orgao === "ecac")!.atrasada, true);
  // desligar mantém só o que ficou marcado; religar não apaga a data das que continuam
  definirCaixas(db, [a, b], [`${a}:ecac`]);
  assert.deepEqual(caixas(db, HOJE).map((c) => `${c.cliente_id}:${c.orgao}:${c.ultima_conferencia}`), [`${a}:ecac:2026-12-15`]);
});

test("governo: mensagem com prazo, anexo conferido pelo conteúdo e Meu dia", () => {
  const { db, a } = preparar();
  definirCaixas(db, [a], [`${a}:ecac`]);
  assert.throws(() => registrarMensagem(db, { cliente_id: a, orgao: "ecac", assunto: " ", recebida_em: HOJE, prazo: null, observacao: null }, "ana", HOJE), /assunto/);
  assert.throws(() => registrarMensagem(db, { cliente_id: a, orgao: "ecac", assunto: "Intimação", recebida_em: HOJE, prazo: null, observacao: null,
    anexo: { nome: "x.exe", dados: Buffer.from("MZ...") } }, "ana", HOJE), /PDF, PNG ou JPG/);
  const id = registrarMensagem(db, { cliente_id: a, orgao: "ecac", assunto: "Intimação DCTFWeb", recebida_em: HOJE, prazo: "2026-12-22", observacao: "responder",
    anexo: { nome: "print.png", dados: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]) } }, "ana", HOJE);
  registrarMensagem(db, { cliente_id: a, orgao: "ecac", assunto: "Aviso sem prazo", recebida_em: HOJE, prazo: null, observacao: null }, "ana", HOJE);
  assert.equal(anexoDaMensagem(db, id)!.tipo, "image/png");
  assert.equal(caixas(db, HOJE)[0].ultima_conferencia, HOJE); // registrar conta como conferência
  const [m] = mensagens(db, HOJE);
  assert.deepEqual([m.assunto, m.dias], ["Intimação DCTFWeb", 4]);
  const gov = itensMeuDia(db, HOJE).filter((i) => i.grupo === "Governo");
  assert.deepEqual(gov.map((i) => i.chave), [`gm${id}`]); // sem prazo e caixa em dia não aparecem
  assert.equal(resolverMensagem(db, id, "ana"), true);
  assert.equal(alertasGoverno(db, HOJE).prazos.length, 0);
  assert.equal(mensagens(db, HOJE, "todas").length, 2);
  assert.equal(reabrirMensagem(db, id), true);
  assert.equal(excluirMensagem(db, id), true);
  // caixa atrasada vira um item por órgão
  const gov2 = itensMeuDia(db, "2027-01-10").filter((i) => i.grupo === "Governo");
  assert.match(gov2.map((i) => i.motivo).join(), /1 cliente\(s\) sem conferir há 7 dia\(s\)/);
  assert.equal(tipoDoAnexo(Buffer.from("%PDF-1.7")), "application/pdf");
  assert.equal(tipoDoAnexo(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
});

test("governo: migração 016 desfaz e refaz", () => {
  const db = abrirBanco(":memory:");
  desfazerMigracao(db, "016-governo");
  assert.equal(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'governo_mensagens'`).get(), undefined);
  aplicarMigracoes(db, MIGRACOES_REVERSIVEIS);
  assert.ok(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'governo_caixas'`).get());
});
