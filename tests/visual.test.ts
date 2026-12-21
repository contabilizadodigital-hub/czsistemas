import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { contadoresMenu } from "../src/lib/menu-contadores.ts";
import { contarNotas, ESTADO_NOTA, listarNotas, type StatusNota } from "../src/lib/nfse/servico.ts";

function banco() {
  const db = abrirBanco(":memory:");
  const sis = (db.prepare("SELECT id FROM sistemas WHERE slug='portal'").get() as { id: number }).id;
  const cli = Number(db.prepare("INSERT INTO clientes (nome) VALUES ('Padaria')").run().lastInsertRowid);
  const fat = (venc: string, status = "pendente") => Number(db.prepare(`INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento, status)
    VALUES (?, ?, 'Honorários', ?, 10000, ?, ?)`).run(cli, sis, venc.slice(0, 7), venc, status).lastInsertRowid);
  return { db, cli, fat };
}

test("estados da nota: Autorizada só para nota emitida (com chave da Sefin)", () => {
  const autorizadas = (Object.keys(ESTADO_NOTA) as StatusNota[]).filter((s) => ESTADO_NOTA[s].rotulo === "Autorizada");
  assert.deepEqual(autorizadas, ["emitida"]);
  assert.equal(ESTADO_NOTA.emitindo.rotulo, "Processando");
  assert.equal(ESTADO_NOTA.rejeitada.tom, "bad");
  assert.equal(ESTADO_NOTA.cancelada.tom, "inativo");
});

test("tela Notas fiscais: filtros e contagem só do ambiente atual", () => {
  const { db, cli, fat } = banco();
  const ins = db.prepare(`INSERT INTO nfse_notas (fatura_id, cliente_id, ambiente, serie, numero_dps, id_dps, valor_centavos, status) VALUES (?, ?, ?, '1', ?, ?, 10000, ?)`);
  ins.run(fat("2026-11-10", "paga"), cli, "2", 1, "D1", "emitida");
  ins.run(fat("2026-11-10"), cli, "2", 2, "D2", "rejeitada");
  ins.run(fat("2026-11-10"), cli, "2", 3, "D3", "cancelada");
  ins.run(fat("2026-11-10"), cli, "1", 1, "P1", "emitida"); // produção: não aparece com o ambiente em teste
  assert.deepEqual(contarNotas(db), { atencao: 1, autorizadas: 1, canceladas: 1, todas: 3 });
  assert.deepEqual(listarNotas(db, "atencao").map((n) => n.id_dps), ["D2"]);
  assert.deepEqual(listarNotas(db, "todas").map((n) => n.id_dps), ["D3", "D2", "D1"]);
  assert.equal(listarNotas(db, "todas")[0].cliente, "Padaria");
});

test("contadores do menu: só o que venceu", () => {
  const { db, fat } = banco();
  fat("2026-12-01"); fat("2026-12-30"); fat("2026-11-01", "paga");
  assert.deepEqual(contadoresMenu(db, "2026-12-21"), { cobranca: 1, obrigacoes: 0 });
});

import { situacaoSync } from "../src/lib/situacao-sync.ts";
test("situação da sincronização: verde em dia, amarelo atrasada, cinza nunca", () => {
  const agora = Date.parse("2026-12-21T12:00:00Z");
  assert.deepEqual(situacaoSync(null, 30, agora), { tom: "inativo", texto: "ainda não sincronizado" });
  assert.deepEqual(situacaoSync("2026-12-21 11:48:00", 30, agora), { tom: "ok", texto: "sincronizado há 12 min" });
  assert.equal(situacaoSync("2026-12-21 09:00:00", 30, agora).tom, "warn");    // passou 3× o intervalo
  assert.equal(situacaoSync("2026-12-21 09:00:00", 0, agora).tom, "ok");      // automático desligado: 1 dia
  assert.equal(situacaoSync("2026-12-19 09:00:00", 0, agora).texto, "sincronizado em 19/12");
});

import { acaoPrincipal, precisaAtencao, situacaoFatura } from "../src/lib/faturamento-tela.ts";
test("faturamento: uma ação principal por linha e o filtro de atenção", () => {
  const h = "2026-12-21";
  const semNfse = { nfse: false, viva: false, problema: false };
  const nfse = { nfse: true, viva: false, problema: false };
  assert.equal(acaoPrincipal({ status: "pendente", vencimento: "2026-12-05" }, semNfse, h), "cobrar");
  assert.equal(acaoPrincipal({ status: "pendente", vencimento: "2026-12-30" }, semNfse, h), "baixa");
  assert.equal(acaoPrincipal({ status: "paga", vencimento: "2026-12-05" }, nfse, h), "emitir");
  assert.equal(acaoPrincipal({ status: "paga", vencimento: "2026-12-05" }, { ...nfse, viva: true }, h), null);
  assert.equal(acaoPrincipal({ status: "paga", vencimento: "2026-12-05" }, semNfse, h), null);
  assert.equal(acaoPrincipal({ status: "cancelada", vencimento: "2026-12-05" }, nfse, h), null);
  assert.equal(precisaAtencao({ status: "pendente", vencimento: "2026-12-30" }, semNfse, h), false);
  assert.equal(precisaAtencao({ status: "pendente", vencimento: "2026-12-30", status_origem: "sem_informacao" }, semNfse, h), true);
  assert.equal(precisaAtencao({ status: "paga", vencimento: "2026-12-05" }, { ...nfse, viva: true, problema: true }, h), true);
  assert.deepEqual(situacaoFatura({ status: "pendente", vencimento: "2026-12-05" }, h), { rotulo: "Atrasada 16 dias", tom: "bad" });
  assert.deepEqual(situacaoFatura({ status: "cancelada", vencimento: "2026-12-05", status_origem: "estornada" }, h), { rotulo: "Estornada", tom: "inativo" });
});

import { situacaoCliente } from "../src/lib/clientes-tela.ts";

test("clientes: situação e próximo passo por prioridade", () => {
  const base = { id: 7, ativo: 1, atraso: 0, fatura_atrasada: null, faltas: [] as ("regime" | "horas")[], emRisco: false };
  assert.deepEqual(situacaoCliente(base), { rot: "Em dia", tom: "ok", passo: null, href: null, atencao: false });
  assert.equal(situacaoCliente({ ...base, ativo: 0, atraso: 100 }).rot, "Inativo");
  const at = situacaoCliente({ ...base, atraso: 100, fatura_atrasada: 3, emRisco: true, faltas: ["regime"] });
  assert.equal(at.rot, "Em atraso"); assert.equal(at.href, "/cobranca?f=3"); assert.equal(at.tom, "bad");
  assert.equal(situacaoCliente({ ...base, emRisco: true, faltas: ["regime"] }).rot, "Em risco");
  const inc = situacaoCliente({ ...base, faltas: ["regime", "horas"] });
  assert.equal(inc.rot, "Cadastro incompleto"); assert.equal(inc.passo, "Completar (2)"); assert.equal(inc.href, "/clientes?id=7#cadastro"); assert.ok(inc.atencao);
});

import { confirmacaoValida, estadoEmissao, etapaAtual } from "../src/lib/nfse/etapas.ts";

test("emissão em etapas: estados e palavra EMITIR só em Produção", () => {
  const b = { previa: false, pendencias: 0, conferido: false, enviando: false, resultado: null };
  assert.equal(estadoEmissao(b), "rascunho");
  assert.equal(estadoEmissao({ ...b, previa: true, pendencias: 2 }), "aguardando");
  assert.equal(estadoEmissao({ ...b, previa: true, pendencias: 2, conferido: true }), "aguardando");
  assert.equal(estadoEmissao({ ...b, previa: true }), "aguardando");
  assert.equal(estadoEmissao({ ...b, previa: true, conferido: true }), "pronta");
  assert.equal(estadoEmissao({ ...b, previa: true, conferido: true, enviando: true }), "processando");
  assert.equal(estadoEmissao({ ...b, resultado: { ok: true } }), "autorizada");
  assert.equal(estadoEmissao({ ...b, resultado: { ok: false } }), "rejeitada");
  assert.equal(estadoEmissao({ ...b, resultado: { ok: false, semResposta: true } }), "sem_resposta");
  assert.deepEqual([etapaAtual("rascunho", false), etapaAtual("aguardando", true), etapaAtual("aguardando", false), etapaAtual("pronta", false), etapaAtual("autorizada", false), etapaAtual("rejeitada", false)], [0, 1, 3, 4, 5, 4]);
  assert.ok(confirmacaoValida("2", ""));
  assert.ok(!confirmacaoValida("1", ""));
  assert.ok(!confirmacaoValida("1", "emiti"));
  assert.ok(confirmacaoValida("1", " emitir "));
});
