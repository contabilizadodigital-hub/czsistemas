import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { abrirBanco } from "../src/lib/db.ts";
import { buscarPedidosZapflow, classificar, pedidosParaResponder, resolverPedido, sugerirResposta, vincularCliente } from "../src/lib/autoatendimento.ts";

const HOJE = "2026-12-19";

function preparar() {
  const db = abrirBanco(":memory:");
  const cli = Number(db.prepare(`INSERT INTO clientes (nome, documento, telefone) VALUES ('Padaria Pão Dourado', '11444777000161', '(27) 99999-0000')`).run().lastInsertRowid);
  const esc = (db.prepare(`SELECT id FROM sistemas WHERE slug = 'esc'`).get() as { id: number } | undefined)?.id
    ?? Number(db.prepare(`INSERT INTO sistemas (slug, nome, area) VALUES ('esc', 'Escritório', 'escritorio')`).run().lastInsertRowid);
  db.prepare(`INSERT OR REPLACE INTO sistemas (slug, nome, area, api_url, api_token) VALUES ('zapflow', 'ZapFlow', 'zapflow', 'http://zap.local/api/central/{recurso}', 'tk')`).run();
  return { db, cli, esc };
}

test("autoatendimento: classifica os pedidos padrão", () => {
  assert.equal(classificar("bom dia, me manda a 2ª via do boleto?"), "boleto");
  assert.equal(classificar("segunda via da mensalidade"), "boleto");
  assert.equal(classificar("qual o valor do DAS?"), "guia");
  assert.equal(classificar("me manda o boleto da guia"), "guia");
  assert.equal(classificar("preciso da certidão negativa"), "certidao");
  assert.equal(classificar("CND federal pf"), "certidao");
  assert.equal(classificar("informe de rendimentos 2026"), "informe");
  assert.equal(classificar("falta algum documento?"), "documentos");
  assert.equal(classificar("oi, tudo bem?"), null);
});

test("autoatendimento: sugestões com os dados da Central (só informação)", () => {
  const { db, cli, esc } = preparar();
  const p = (intencao: "boleto" | "guia" | "documentos" | "certidao" | "informe") => sugerirResposta(db, { cliente_id: cli, intencao, contato_nome: null }, HOJE);
  assert.match(p("boleto"), /Não encontramos nenhum boleto em aberto/);
  db.prepare(`INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento) VALUES (?, ?, 'Honorários 12/2026', '2026-12', 50000, '2026-12-10')`).run(cli, esc);
  assert.match(p("boleto"), /Olá, Padaria![\s\S]*Honorários 12\/2026: R\$\s?500,00, vencimento em 10\/12\/2026 \(vencido\)/);
  assert.match(p("guia"), /ainda não está pronta/);
  db.prepare(`INSERT INTO guias (cliente_id, tipo, competencia, valor_centavos, vencimento, pix, arquivo_nome, pdf, sha256, status) VALUES (?, 'DAS', '2026-11', 15000, '2026-12-20', '00020126PIX', 'das.pdf', ?, ?, 'confirmada')`)
    .run(cli, Buffer.from("%PDF"), crypto.randomBytes(8).toString("hex"));
  const g = p("guia");
  assert.match(g, /DAS[\s\S]*R\$\s?150,00[\s\S]*20\/12\/2026[\s\S]*00020126PIX/);
  assert.match(p("documentos"), /não falta nenhum documento/);
  const tipo = Number(db.prepare(`INSERT INTO documentos_tipos (nome) VALUES ('Extratos bancários')`).run().lastInsertRowid);
  db.prepare(`INSERT INTO documentos_itens (cliente_id, tipo_id, mes, referencia) VALUES (?, ?, '2026-12', '2026-11')`).run(cli, tipo);
  assert.match(p("documentos"), /• Extratos bancários/);
  assert.match(p("certidao"), /Não temos uma certidão válida/);
  db.prepare(`INSERT INTO certidoes (cliente_id, tipo, validade, arquivo_nome, pdf, sha256, status) VALUES (?, 'federal', '2027-02-01', 'cnd.pdf', ?, 'x1', 'salva')`).run(cli, Buffer.from("%PDF"));
  db.prepare(`INSERT INTO certidoes (cliente_id, tipo, validade, arquivo_nome, pdf, sha256, status) VALUES (?, 'fgts', '2026-12-01', 'crf.pdf', ?, 'x2', 'salva')`).run(cli, Buffer.from("%PDF"));
  const c = p("certidao");
  assert.match(c, /CND Federal, válida até 01\/02\/2027/);
  assert.doesNotMatch(c, /FGTS/); // vencida não aparece
  assert.match(p("informe"), /informe de rendimentos/);
  // sem cliente identificado: só avisa que vai verificar, sem dado nenhum
  assert.match(sugerirResposta(db, { cliente_id: null, intencao: "boleto", contato_nome: "Maria Souza" }, HOJE), /^Olá, Maria! Recebemos o seu pedido \(2ª via do boleto\)/);
  assert.doesNotMatch(p("guia"), /11444777000161/);
});

test("autoatendimento: busca no ZapFlow, identifica o cliente e não repete", async () => {
  const { db, cli } = preparar();
  const urls: string[] = [];
  let lote = [
    { id: "m1", texto: "me manda a segunda via do boleto", recebido_em: "2026-12-18T10:00:00.000Z", telefone: "5527999990000", contato_nome: "Padaria" },
    { id: "m2", texto: "obrigado pelo documento", recebido_em: "2026-12-18T11:00:00.000Z", telefone: "5511988887777" },
    { id: "m3", texto: "tudo certo?", recebido_em: "2026-12-18T12:00:00.000Z" },
  ];
  const f = (async (u: string, init?: RequestInit) => {
    urls.push(u);
    assert.equal((init!.headers as Record<string, string>).Authorization, "Bearer tk");
    return new Response(JSON.stringify({ data: lote }), { status: 200 });
  }) as typeof fetch;
  assert.deepEqual(await buscarPedidosZapflow(db, f), { novos: 2, ignorados: 1 });
  assert.equal(urls[0], "http://zap.local/api/central/pedidos");
  const l = pedidosParaResponder(db);
  assert.deepEqual(l.map((p) => [p.externo_id, p.intencao, p.cliente_id]), [["m1", "boleto", cli], ["m2", "documentos", null]]);
  assert.deepEqual(await buscarPedidosZapflow(db, f), { novos: 0, ignorados: 1 });
  assert.equal(urls[1], `http://zap.local/api/central/pedidos?desde=${encodeURIComponent("2026-12-18T11:00:00.000Z")}`);
  vincularCliente(db, l[1].id, cli);
  assert.equal(pedidosParaResponder(db)[1].cliente_id, cli);
  assert.equal(resolverPedido(db, l[0].id, "descartado", "eu"), 1);
  assert.equal(resolverPedido(db, l[0].id, "enviado", "eu"), 0); // já resolvido
  assert.equal(pedidosParaResponder(db).length, 1);
  lote = [];
  const f404 = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
  await assert.rejects(buscarPedidosZapflow(db, f404), /Atualize o ZapFlow/);
});
