import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { abrirBanco } from "../src/lib/db.ts";
import { buscarPedidos, classificar, pedidosParaResponder, resolverPedido, sugerirResposta, vincularCliente } from "../src/lib/autoatendimento.ts";

const HOJE = "2026-12-19";

function preparar() {
  const db = abrirBanco(":memory:");
  const cli = Number(db.prepare(`INSERT INTO clientes (nome, documento, telefone) VALUES ('Padaria Pão Dourado', '11444777000161', '(27) 99999-0000')`).run().lastInsertRowid);
  const esc = (db.prepare(`SELECT id FROM sistemas WHERE slug = 'esc'`).get() as { id: number } | undefined)?.id
    ?? Number(db.prepare(`INSERT INTO sistemas (slug, nome, area) VALUES ('esc', 'Escritório', 'escritorio')`).run().lastInsertRowid);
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

test("autoatendimento: separa os pedidos das conversas, identifica o cliente e não repete", () => {
  const { db, cli } = preparar();
  const ct = (tel: string, nome: string, tipo = "desconhecido") => Number(db.prepare(`INSERT INTO wa_contatos (chave, telefone, nome, tipo) VALUES (?, ?, ?, ?)`).run(tel, tel, nome, tipo).lastInsertRowid);
  const msg = (c: number, texto: string, em: string, historico = 0, de = "contato") => Number(db.prepare(`INSERT INTO wa_mensagens (contato_id, de, texto, situacao, em, historico) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(c, de, texto, de === "contato" ? "recebida" : "enviada", em, historico).lastInsertRowid);
  const a = ct("5527999990000", "Padaria"), b = ct("5511988887777", "Outra"), respondido = ct("5511977776666", "Já respondido"), ign = ct("5511966665555", "Amigo", "ignorado");
  const m1 = msg(a, "me manda a segunda via do boleto", "2026-12-18T10:00:00.000Z"), m2 = msg(b, "obrigado pelo documento", "2026-12-18T11:00:00.000Z");
  msg(b, "tudo certo?", "2026-12-18T12:00:00.000Z");
  msg(a, "preciso da certidão", "2026-10-01T10:00:00.000Z", 1);                     // histórico importado não vira pedido
  msg(respondido, "qual o valor do DAS?", "2026-12-18T10:00:00.000Z"); msg(respondido, "R$ 150", "2026-12-18T10:05:00.000Z", 0, "escritorio");
  msg(ign, "manda o boleto", "2026-12-18T10:00:00.000Z");
  assert.deepEqual(buscarPedidos(db), { novos: 2, ignorados: 1 });
  const l = pedidosParaResponder(db);
  assert.deepEqual(l.map((p) => [p.externo_id, p.intencao, p.cliente_id]), [[`wa:${m1}`, "boleto", cli], [`wa:${m2}`, "documentos", null]]);
  assert.equal(buscarPedidos(db).novos, 0);
  vincularCliente(db, l[1].id, cli);
  assert.equal(pedidosParaResponder(db)[1].cliente_id, cli);
  assert.equal(resolverPedido(db, l[0].id, "descartado", "eu"), 1);
  assert.equal(resolverPedido(db, l[0].id, "enviado", "eu"), 0); // já resolvido
  assert.equal(pedidosParaResponder(db).length, 1);
});
