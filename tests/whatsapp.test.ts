import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco, type DB } from "../src/lib/db.ts";
import { gruposMenu } from "../src/lib/menu-grupos.ts";
import { aplicarMigracoes, desfazerMigracao } from "../src/lib/migracoes.ts";
import { lerMensagem } from "../src/lib/whatsapp/mensagens.ts";
import {
  buscar, cadastrarCliente, chaveTelefone, citadosNoTexto, conversas, esperandoResposta, ignorar, indiceClientes, leadDoContato, ligarAoCliente, mensagens, noFiltro, novaConversa,
  registrarMensagem, semResposta, sugerirOrigem, vendasEmAndamento, contato, type NovaMensagem,
} from "../src/lib/whatsapp/contatos.ts";
import { conectarWhatsApp, desconectarWhatsApp, enviarWhatsApp, gerarQr, situacaoWhatsApp, versaoDaTela } from "../src/lib/whatsapp/conexao.ts";
import { gravarSessao, lerSessao, estadoDaSessao } from "../src/lib/whatsapp/sessao.ts";
import { pendenciasDoCliente, preparoConfere, registrarPreparo } from "../src/lib/whatsapp/painel.ts";
import type { Eventos, Fabrica } from "../src/lib/whatsapp/motor.ts";
import { criarProposta, proposta, converterProposta } from "../src/lib/propostas.ts";

process.env.NFSE_CHAVE = "ab".repeat(32);

const cliente = (db: DB, nome: string, telefone: string | null, documento: string | null = null) =>
  Number(db.prepare(`INSERT INTO clientes (nome, telefone, documento) VALUES (?, ?, ?)`).run(nome, telefone, documento).lastInsertRowid);
let n = 0;
const chegou = (x: Partial<NovaMensagem> & { telefone: string | null }): NovaMensagem => ({
  waId: `M${++n}`, jid: `${x.telefone}@s.whatsapp.net`, lid: null, nome: "Fulano", minha: false, tipo: "texto", texto: "oi", em: new Date(Date.UTC(2026, 11, 22, 12, 0, n)).toISOString(), ...x,
});

test("whatsapp: lê mensagens e ignora grupo, status e avisos internos", () => {
  const m = (message: unknown, key = {}, resto = {}) => ({ key: { remoteJid: "5527999110101@s.whatsapp.net", id: "A1", fromMe: false, ...key }, message, messageTimestamp: 1766400000, pushName: "Marcos", ...resto });
  const t = lerMensagem(m({ conversation: "Bom dia" }))!;
  assert.deepEqual([t.telefone, t.texto, t.nome, t.em, t.minha], ["5527999110101", "Bom dia", "Marcos", "2025-12-22T10:40:00.000Z", false]);
  assert.equal(lerMensagem(m({ conversation: "x" }, { remoteJid: "123@g.us" })), null);
  assert.equal(lerMensagem(m({ conversation: "x" }, { remoteJid: "status@broadcast" })), null);
  assert.equal(lerMensagem(m({ protocolMessage: {} })), null);
  assert.equal(lerMensagem(m({ reactionMessage: { text: "👍" } })), null);
  assert.equal(lerMensagem(m(null)), null);
  const d = lerMensagem(m({ documentWithCaptionMessage: { message: { documentMessage: { fileName: "extrato.pdf", mimetype: "application/pdf", fileLength: { toString: () => "2048" }, caption: "segue" } } } }))!;
  assert.deepEqual([d.tipo, d.texto, d.midia], ["arquivo", "segue", { nome: "extrato.pdf", mime: "application/pdf", tamanho: 2048, segundos: null }]);
  const a = lerMensagem(m({ audioMessage: { mimetype: "audio/ogg; codecs=opus", seconds: 34 } }))!;
  assert.deepEqual([a.tipo, a.midia?.mime, a.midia?.segundos], ["audio", "audio/ogg", 34]);
  // contato sem número à vista: o número vem no senderPn; numa mensagem MINHA o senderPn sou eu e não pode virar o contato
  assert.equal(lerMensagem(m({ conversation: "x" }, { remoteJid: "999@lid", senderPn: "5527988887777@s.whatsapp.net" }))!.telefone, "5527988887777");
  const minha = lerMensagem(m({ conversation: "x" }, { remoteJid: "999@lid", senderPn: "5527000000000@s.whatsapp.net", fromMe: true }))!;
  assert.deepEqual([minha.telefone, minha.lid, minha.minha, minha.nome], [null, "999@lid", true, null]);
});

test("whatsapp: reconhece o cliente pelo telefone, com ou sem o 9 e sem confundir DDD", () => {
  const db = abrirBanco(":memory:");
  assert.equal(chaveTelefone("(27) 99911-0101"), chaveTelefone("552799110101"));
  assert.notEqual(chaveTelefone("(27) 99911-0101"), chaveTelefone("(11) 99911-0101"));
  const rota = cliente(db, "Transportadora Rota Norte", "(27) 99911-0101");
  cliente(db, "Loja A", "(27) 98888-0000"); cliente(db, "Loja B", "27988880000");
  registrarMensagem(db, chegou({ telefone: "552799110101", nome: "Marcos" })); // sem o 9
  registrarMensagem(db, chegou({ telefone: "5511999110101", nome: "Outro DDD" }));
  registrarMensagem(db, chegou({ telefone: "5527988880000", nome: "Dono de duas" }));
  const l = conversas(db), por = (t: string) => l.find((c) => c.titulo === t)!;
  assert.equal(por("Marcos").cliente?.id, rota);
  assert.equal(por("Outro DDD").cliente, null);
  assert.equal(por("Dono de duas").cliente, null);                                   // dois cadastros: a pessoa escolhe
  assert.equal(indiceClientes(db).doTelefone("5527988880000").length, 2);
  assert.deepEqual([l.filter(noFiltro.clientes).length, l.filter(noFiltro.novos).length, l.filter(noFiltro.esperando).length], [1, 2, 3]);
  assert.equal(buscar(l, "rota nórte").length, 1);
  assert.equal(buscar(l, "99110101").length, 2);
});

test("whatsapp: sem duplicar, espera, mensagem do celular, fora de ordem e número que aparece depois", () => {
  const db = abrirBanco(":memory:");
  const m = chegou({ telefone: "5527999330303" });
  assert.ok(registrarMensagem(db, m));
  assert.equal(registrarMensagem(db, m), null);
  registrarMensagem(db, chegou({ telefone: "5527999330303", texto: "e aí?" }));
  assert.deepEqual([esperandoResposta(db), conversas(db)[0].nao_lidas, conversas(db)[0].espera_desde], [1, 2, m.em]); // espera conta da primeira
  registrarMensagem(db, chegou({ telefone: "5527999330303", minha: true, texto: "respondi no celular" }));
  assert.deepEqual([esperandoResposta(db), conversas(db)[0].previa, conversas(db)[0].etapa], [0, "Você: respondi no celular", "conversa"]);
  registrarMensagem(db, chegou({ telefone: "5527999330303", texto: "antiga", em: "2026-12-01T10:00:00.000Z" })); // chegou atrasada
  assert.equal(esperandoResposta(db), 0);
  registrarMensagem(db, chegou({ telefone: null, jid: "77@lid", lid: "77@lid", texto: "sem número" }));
  registrarMensagem(db, chegou({ telefone: "5527999440404", jid: "77@lid", lid: "77@lid", texto: "agora com número" }));
  const c = conversas(db).find((x) => x.lid === "77@lid")!;
  assert.equal(c.telefone, "5527999440404");
  assert.equal(mensagens(db, c.id).length, 2);
  semResposta(db, c.id);
  assert.equal(esperandoResposta(db), 0);
  ignorar(db, c.id);
  registrarMensagem(db, chegou({ telefone: "5527999440404", jid: "77@lid", lid: "77@lid" }));
  assert.equal(esperandoResposta(db), 0);
  assert.equal(conversas(db).length, 1);
});

test("whatsapp: origem sugerida, nome citado, contato novo vira proposta e cliente", () => {
  const db = abrirBanco(":memory:");
  assert.equal(sugerirOrigem("Oi! Vi vocês no Instagram", null), "Instagram");
  assert.equal(sugerirOrigem("Quero um orçamento", "https://www.instagram.com/p/x"), "Instagram");
  assert.equal(sugerirOrigem("A Carla me indicou vocês", null), "Indicação");
  assert.equal(sugerirOrigem("Bom dia", null), null);
  cliente(db, "Ana Paula Souza", null);
  assert.deepEqual(citadosNoTexto(indiceClientes(db).lista, ["aqui é o Rafael, irmão da Ana Paula."]).map((c) => c.nome), ["Ana Paula Souza"]);
  assert.equal(citadosNoTexto(indiceClientes(db).lista, ["Ana quer falar"]).length, 0);
  registrarMensagem(db, chegou({ telefone: "5527999220202", nome: "Juliana", texto: "Vi vocês no Instagram" }));
  const j = conversas(db)[0];
  assert.deepEqual([j.tipo, j.origem, j.etapa], ["novo", "Instagram", "novo"]);
  const sis = (db.prepare(`SELECT id FROM sistemas WHERE area = 'escritorio' LIMIT 1`).get() as { id: number }).id;
  const p = criarProposta(db, { nome: "Juliana", telefone: "(27) 99922-0202", sistema_id: sis, plano: "Simples", valor_centavos: 39000, ciclo: "mensal", dia_vencimento: 10, valida_ate: "2027-01-10", lead_zapflow: leadDoContato(j.id) } as Parameters<typeof criarProposta>[1], "eu");
  assert.equal(contato(db, j.id)!.etapa, "novo");                                    // criada, mas ainda não enviada
  const prep = { tipo: "proposta" as const, ids: [p.id] };
  assert.deepEqual([preparoConfere(db, prep, null, j.id), preparoConfere(db, prep, null, j.id + 1)], [true, false]);
  registrarPreparo(db, prep, { id: 1, nome: "eu" }, "2026-12-22");
  assert.equal(vendasEmAndamento(db)[0].proposta?.valor_centavos, 39000);
  assert.equal(contato(db, j.id)!.etapa, "proposta");
  db.prepare(`UPDATE propostas SET status = 'aceita', aceita_em = '2026-12-22', contrato_status = 'assinado' WHERE id = ?`).run(p.id);
  assert.equal(proposta(db, p.id)!.status, "aceita");
  const { clienteId } = converterProposta(db, p.id, { inicio: "2027-01-01", marcarObrigacoes: false });
  assert.deepEqual([contato(db, j.id)!.cliente_id, contato(db, j.id)!.etapa], [clienteId, "fechado"]);
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM leads_zapflow`).get() as { n: number }).n, 0);
  const novo = novaConversa(db, { telefone: "(27) 99955-0505", nome: "Diego", clienteId: null });
  assert.throws(() => novaConversa(db, { telefone: "123", nome: null, clienteId: null }), /inválido/);
  assert.throws(() => cadastrarCliente(db, novo, { nome: "Diego", documento: "111" }));
  const r = cadastrarCliente(db, novo, { nome: "Diego ME", documento: "" });
  assert.equal(r.novo, true);
  assert.equal(conversas(db).find((c) => c.id === novo)!.cliente?.nome, "Diego ME");
});

/** Ligação falsa: guarda o que seria enviado. */
function falsa() {
  const f = { ev: null as Eventos | null, enviados: [] as { jid: string; texto: string; arquivo?: string }[], saiu: 0, ligacoes: 0, falhar: false };
  const fabrica: Fabrica = async (_db, ev) => {
    f.ev = ev; f.ligacoes++;
    return { novoId: () => `W${++n}`, endereco: async (t) => (t === "5527900000000" ? null : `${t}@s.whatsapp.net`),
      enviar: async (jid, m) => { if (f.falhar) throw new Error("Connection Closed"); f.enviados.push({ jid, texto: m.texto, arquivo: m.arquivo?.nome }); }, sair: async () => { f.saiu++; }, fechar: () => {} };
  };
  return { f, fabrica };
}

test("whatsapp: QR, conexão, envio só no clique e sem repetir, queda e saída", async () => {
  const db = abrirBanco(":memory:");
  const { f, fabrica } = falsa();
  const id = novaConversa(db, { telefone: "(27) 99955-0505", nome: "Diego", clienteId: null });
  assert.match((await enviarWhatsApp(db, { contatoId: id, texto: "oi", chave: "k0", por: "eu" }) as { erro: string }).erro, /não está conectado/);
  gravarSessao(db, "creds", { resto: 1 });
  await gerarQr(db, fabrica);
  assert.equal(lerSessao(db, "creds"), null);                                       // começa do zero
  f.ev!.qr("codigo");
  assert.equal(situacaoWhatsApp(db).status, "qr");
  f.ev!.aberto("5527999990001", "Teste");
  assert.deepEqual([situacaoWhatsApp(db).status, situacaoWhatsApp(db).ligada, situacaoWhatsApp(db).numero], ["conectado", true, "5527999990001"]);

  // receber não dispara nenhum envio
  await f.ev!.mensagem({ ...chegou({ telefone: "5527999550505", texto: "oi" }), link: null, midia: null } as never, async () => Buffer.alloc(0));
  assert.equal(f.enviados.length, 0);
  const v = versaoDaTela(db);
  const [a, b] = await Promise.all([enviarWhatsApp(db, { contatoId: id, texto: "tudo bem?", chave: "k1", por: "eu" }), enviarWhatsApp(db, { contatoId: id, texto: "tudo bem?", chave: "k1", por: "eu" })]);
  assert.ok(a.ok && b.ok);
  assert.equal(f.enviados.length, 1);
  assert.notEqual(versaoDaTela(db), v);
  assert.equal(contato(db, id)!.espera_desde, null);
  const waId = (db.prepare(`SELECT wa_id FROM wa_mensagens WHERE chave = 'k1'`).get() as { wa_id: string }).wa_id;
  f.ev!.situacao(waId, "lida"); f.ev!.situacao(waId, "entregue");                    // confirmação atrasada não volta atrás
  assert.equal(mensagens(db, id).find((m) => m.texto === "tudo bem?")!.situacao, "lida");
  // o próprio envio volta como mensagem "minha": não duplica
  await f.ev!.mensagem({ ...chegou({ telefone: "5527999550505", minha: true, waId }), link: null, midia: null } as never, async () => Buffer.alloc(0));
  assert.equal(mensagens(db, id).length, 2);

  assert.equal((await enviarWhatsApp(db, { contatoId: id, texto: "x".repeat(1100), chave: "k2", arquivo: { nome: "a.pdf", mime: "application/pdf", conteudo: Buffer.from("%PDF") }, por: "eu" })).ok, false);
  assert.ok((await enviarWhatsApp(db, { contatoId: id, texto: "", chave: "k3", arquivo: { nome: "a.pdf", mime: "application/pdf", conteudo: Buffer.from("%PDF") }, por: "eu" })).ok);
  assert.equal(f.enviados.at(-1)!.arquivo, "a.pdf");
  const sem = novaConversa(db, { telefone: "(27) 90000-0000", nome: "Sem", clienteId: null });
  assert.match((await enviarWhatsApp(db, { contatoId: sem, texto: "oi", chave: "k4", por: "eu" }) as { erro: string }).erro, /não tem WhatsApp/);
  f.falhar = true;
  assert.equal((await enviarWhatsApp(db, { contatoId: id, texto: "falha", chave: "k5", por: "eu" })).ok, false);
  assert.equal((await enviarWhatsApp(db, { contatoId: id, texto: "falha", chave: "k5", por: "eu" })).ok, false);
  assert.equal(mensagens(db, id).find((m) => m.texto === "falha")!.situacao, "falhou");

  // mídia: guarda, e a maior que 5 MB não é baixada
  let baixou = 0;
  await f.ev!.mensagem({ ...chegou({ telefone: "5527999550505", tipo: "arquivo", texto: "" }), link: null, midia: { nome: "e.pdf", mime: "application/pdf", tamanho: 4, segundos: null } } as never, async () => { baixou++; return Buffer.from("%PDF"); });
  await f.ev!.mensagem({ ...chegou({ telefone: "5527999550505", tipo: "arquivo", texto: "" }), link: null, midia: { nome: "g.pdf", mime: "application/pdf", tamanho: 9e6, segundos: null } } as never, async () => { baixou++; return Buffer.alloc(1); });
  const arqs = mensagens(db, id).filter((m) => m.de === "contato" && m.tipo === "arquivo");
  assert.deepEqual([baixou, arqs[0].tem_arquivo, arqs[1].tem_arquivo, /5 MB/.test(arqs[1].erro!)], [1, 1, 0, true]);

  // caiu a internet: tenta de novo, continua ligada; saiu pelo celular: desliga e apaga a sessão
  gravarSessao(db, "creds", { x: 1 });
  f.ev!.fechado(428);
  assert.deepEqual([situacaoWhatsApp(db).status, situacaoWhatsApp(db).ligada], ["desligado", true]);
  await conectarWhatsApp(db);
  f.ev!.aberto("5527999990001", null);
  f.ev!.fechado(401);
  assert.deepEqual([situacaoWhatsApp(db).ligada, lerSessao(db, "creds")], [false, null]);
  await gerarQr(db); f.ev!.aberto("5527999990001", null);
  await desconectarWhatsApp(db);
  assert.deepEqual([f.saiu, situacaoWhatsApp(db).status, situacaoWhatsApp(db).ligada, conversas(db).length], [1, "desligado", false, 2]);
});

test("whatsapp: QR vencido não fica tentando sozinho", async () => {
  const db = abrirBanco(":memory:");
  const { f, fabrica } = falsa();
  await gerarQr(db, fabrica);
  f.ev!.qr("x"); f.ev!.fechado(408);
  await new Promise((r) => setTimeout(r, 1200));
  assert.deepEqual([f.ligacoes, situacaoWhatsApp(db).status], [1, "desligado"]);
  assert.match(situacaoWhatsApp(db).erro!, /venceu/);
});

test("whatsapp: sessão no formato do Baileys, sempre criptografada", async () => {
  const db = abrirBanco(":memory:");
  const b = await import("@whiskeysockets/baileys");
  const s = estadoDaSessao(db, b as never);
  s.salvar();
  await s.state.keys.set({ "pre-key": { "1": { public: Buffer.from("PUBLICA"), private: Buffer.from("SEGREDO-PRIVADO") } }, session: { "x.0": Buffer.from("SEGREDO-PRIVADO") } } as never);
  for (const r of db.prepare(`SELECT id, dados FROM wa_sessao`).all() as { id: string; dados: Uint8Array }[]) {
    const t = Buffer.from(r.dados).toString("latin1");
    assert.ok(!/SEGREDO|private|U0VHUkVETy/.test(t), r.id);
  }
  const outra = estadoDaSessao(db, b as never);
  assert.deepEqual(outra.state.creds.noiseKey, s.state.creds.noiseKey);
  const k = await outra.state.keys.get("pre-key", ["1", "2"]);
  assert.equal(Buffer.from(k["1"].private).toString(), "SEGREDO-PRIVADO");
  assert.equal(k["2"], undefined);
  await outra.state.keys.set({ "pre-key": { "1": null } } as never);
  assert.deepEqual(await outra.state.keys.get("pre-key", ["1"]), {});
});

test("whatsapp: pendências preparam o texto e só registram depois do envio, sem misturar clientes", () => {
  const db = abrirBanco(":memory:"), H = "2026-12-22";
  const c = cliente(db, "Rota Norte Ltda", "(27) 99911-0101"), outro = cliente(db, "Outra", null);
  const sis = (db.prepare(`SELECT id FROM sistemas WHERE area = 'escritorio' LIMIT 1`).get() as { id: number }).id;
  const fat = (cli: number, venc: string) => Number(db.prepare(`INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento, status) VALUES (?, ?, 'Honorários', ?, 145000, ?, 'pendente')`)
    .run(cli, sis, venc.slice(0, 7), venc).lastInsertRowid);
  const f1 = fat(c, "2026-11-10"), f2 = fat(c, "2026-12-10"), fo = fat(outro, "2026-11-10"); fat(c, "2027-01-10");
  const g = Number(db.prepare(`INSERT INTO guias (cliente_id, tipo, competencia, valor_centavos, vencimento, arquivo_nome, pdf, sha256, status) VALUES (?, 'DAS', '2026-11', 41237, '2026-12-28', 'das.pdf', x'25504446', 'h', 'confirmada')`).run(c).lastInsertRowid);
  const ps = pendenciasDoCliente(db, c, "Marcos Vieira", H, { financeiro: true });
  assert.deepEqual(ps.map((p) => p.botao), ["Cobrar", "Enviar"]);
  assert.match(ps[0].titulo, /2 faturas em atraso/);
  assert.match(ps[0].texto, /Olá, Marcos![\s\S]*Total: R\$\s?2\.900,00/);
  assert.deepEqual([ps[0].preparo.ids, ps[1].anexo], [[f1, f2], "das.pdf"]);
  assert.deepEqual(pendenciasDoCliente(db, c, null, H, { financeiro: false }).map((p) => p.botao), ["Enviar"]); // quem não vê o financeiro não vê a dívida
  assert.equal(preparoConfere(db, { tipo: "cobrar", ids: [f1, fo] }, c), false);
  assert.equal(preparoConfere(db, { tipo: "guia", ids: [g] }, outro), false);
  assert.equal(preparoConfere(db, { tipo: "guia", ids: [g] }, null), false);
  assert.equal(preparoConfere(db, ps[0].preparo, c), true);
  const conta = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  assert.deepEqual([conta("cobranca_contatos"), conta("guias_envios")], [0, 0]);
  registrarPreparo(db, ps[0].preparo, { id: 1, nome: "eu" }, H); registrarPreparo(db, ps[1].preparo, { id: 1, nome: "eu" }, H);
  assert.deepEqual([conta("cobranca_contatos"), conta("guias_envios")], [2, 1]);
  assert.deepEqual(pendenciasDoCliente(db, c, null, H, { financeiro: true }).map((p) => p.botao), ["Cobrar"]);
});

test("whatsapp: menu com 9 itens e migração reversível", () => {
  const ctx = { pode: () => true, fiscal: false, site: false, conversas: false, cont: { obrigacoes: 0, cobranca: 0, notas: 0 } };
  const m = gruposMenu({ ...ctx, whatsapp: 3 });
  assert.equal(m.length, 9);
  assert.deepEqual([m[1].rot, m[1].cont, m[1].abas.map((a) => a.rot)], ["WhatsApp", 3, ["Conversas", "Vendas em andamento"]]);
  assert.equal(gruposMenu({ ...ctx, whatsapp: null }).some((g) => g.id === "whatsapp"), false);
  const db = abrirBanco(":memory:");
  const c = cliente(db, "Fica", "(27) 99911-0101");
  ligarAoCliente(db, novaConversa(db, { telefone: "(27) 99911-0101", nome: null, clienteId: c }), c);
  assert.deepEqual(desfazerMigracao(db, "027-whatsapp"), ["031-visitas-do-site", "030-despesas-portal-pagas", "029-despesas-portal", "028-whatsapp-unico", "027-whatsapp"]);
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM clientes`).get() as { n: number }).n, 1);
  aplicarMigracoes(db);
  assert.equal(conversas(db).length, 0);
});
