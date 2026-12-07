import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import {
  candidatosNps, evolucao, marcarEnviada, mensagemNps, notasBaixas, pesquisaPublica, pesquisasDo, prepararLote, registrarNota, responderPorLink,
  resultado, tirarDoLote, trimestreAnterior, trimestreDe,
} from "../src/lib/nps.ts";
import { avaliarRisco } from "../src/lib/risco.ts";

function banco() {
  const db = abrirBanco(":memory:");
  const sis = (db.prepare(`SELECT id FROM sistemas WHERE area = 'escritorio' ORDER BY id LIMIT 1`).get() as { id: number } | undefined)?.id
    ?? Number(db.prepare(`INSERT INTO sistemas (slug, nome, area) VALUES ('esc', 'Escritório', 'escritorio')`).run().lastInsertRowid);
  const cli = (nome: string, assinatura = true) => {
    const id = Number(db.prepare(`INSERT INTO clientes (nome, telefone, sistema_origem_id) VALUES (?, '27999990000', ?)`).run(nome, sis).lastInsertRowid);
    if (assinatura) db.prepare(`INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, ?, 'Plano', 30000, '2026-01-01')`).run(id, sis);
    return id;
  };
  return { db, cli };
}

test("trimestres", () => {
  assert.equal(trimestreDe("2026-12-05"), "2026-T4");
  assert.equal(trimestreDe("2026-01-31"), "2026-T1");
  assert.equal(trimestreAnterior("2026-T1"), "2025-T4");
  assert.equal(trimestreAnterior("2026-T3"), "2026-T2");
});

test("NPS: lote preparado sem enviar, link único, resposta uma vez, nota manual e resultado", () => {
  const { db, cli } = banco();
  const ids = ["Ana Lima", "Bruno Reis", "Carla Dias", "Davi Melo", "Eva Prado"].map((n) => cli(n));
  cli("Sem honorário", false);
  assert.equal(candidatosNps(db, "2026-T4").length, 5); // só quem tem assinatura ativa
  assert.equal(prepararLote(db, "2026-T4", "Ana"), 5);
  assert.equal(prepararLote(db, "2026-T4", "Ana"), 0); // não duplica no trimestre
  const ps = pesquisasDo(db, "2026-T4");
  assert.ok(ps.every((p) => p.enviada_em === null)); // preparar não envia
  assert.equal(new Set(ps.map((p) => p.token)).size, 5);

  tirarDoLote(db, ps[4].id);
  assert.equal(pesquisasDo(db, "2026-T4").length, 4);
  marcarEnviada(db, ps[0].id, "zapflow", "Ana");
  assert.throws(() => tirarDoLote(db, ps[0].id), /não enviada/);

  const msg = mensagemNps(db, ps[0], "https://central.test/s/");
  assert.match(msg, /^Olá, Ana! .*de 0 a 10, quanto você recomendaria .*https:\/\/central\.test\/s\/[\w-]+$/);

  assert.equal(pesquisaPublica(db, "curto"), null);
  assert.equal(pesquisaPublica(db, ps[0].token)!.respondida, false);
  assert.throws(() => responderPorLink(db, ps[0].token, 11, null), /0 a 10/);
  assert.throws(() => responderPorLink(db, ps[0].token, 7.5, null), /0 a 10/);
  responderPorLink(db, ps[0].token, 10, "Atendimento ótimo");
  assert.throws(() => responderPorLink(db, ps[0].token, 3, null), /já foi respondida/);
  responderPorLink(db, ps[1].token, 9, null);
  responderPorLink(db, ps[2].token, 7, null);
  registrarNota(db, ps[3].id, 3, "Demora para responder"); // respondeu no WhatsApp; você registra
  const p3 = pesquisasDo(db, "2026-T4").find((p) => p.id === ps[3].id)!;
  assert.equal(p3.resposta_por, "manual");

  // 4 respostas: 2 promotores, 1 neutro, 1 detrator → NPS = (2 − 1) / 4 = 25
  assert.deepEqual(resultado(db, "2026-T4"), { trimestre: "2026-T4", enviadas: 4, respostas: 4, promotores: 2, neutros: 1, detratores: 1, nps: 25 });
  assert.equal(resultado(db, "2026-T3").nps, null);
  assert.deepEqual(evolucao(db, "2026-12-05").map((r) => r.trimestre), ["2026-T1", "2026-T2", "2026-T3", "2026-T4"]);
  assert.equal(ids.length, 5);
});

test("NPS: nota baixa vira sinal em Clientes em risco; nota boa mais recente tira", () => {
  const { db, cli } = banco();
  const a = cli("Ana Lima"), b = cli("Bruno Reis");
  prepararLote(db, "2026-T3", null);
  const t3 = pesquisasDo(db, "2026-T3");
  registrarNota(db, t3.find((p) => p.cliente_id === a)!.id, 4, "Erro na guia");
  registrarNota(db, t3.find((p) => p.cliente_id === b)!.id, 6, null);
  prepararLote(db, "2026-T4", null);
  registrarNota(db, pesquisasDo(db, "2026-T4").find((p) => p.cliente_id === b)!.id, 9, null); // melhorou

  const nb = notasBaixas(db, "2026-12-05");
  assert.deepEqual([...nb.keys()], [a]);
  const r = avaliarRisco(db, "2026-12-05", null);
  const ra = r.find((c) => c.id === a)!;
  assert.deepEqual(ra.sinais.map((s) => [s.tipo, s.pontos]), [["satisfacao", 25]]);
  assert.match(ra.sinais[0].texto, /nota 4 .*3º trimestre de 2026.*Erro na guia/);
  assert.equal(r.find((c) => c.id === b)!.sinais.length, 0);
  assert.equal(notasBaixas(db, "2027-07-01").size, 0); // dois trimestres depois, sai
});
