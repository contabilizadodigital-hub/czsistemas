import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { ZapSign, telefoneZapsign, type PedidoHttp, type Transporte } from "../src/lib/assinatura/zapsign.ts";
import {
  aceitarProposta, atualizarContrato, cancelarContrato, cancelarProposta, converterProposta, criarProposta,
  gerarContrato, gravarAssinatura, guardarTokenAssinatura, lerAssinatura, linkContratoAssinado, listaPropostas, mensagemContrato, mensagemProposta,
  planosDaCentral, proposta, propostaPublica, propostasPorLead, provedorAssinatura, recusarPropostaPublica, textoContrato, tokensAssinatura,
  gerarContratoGovbr, pdfDoContrato, pdfContratoPublico, receberContratoAssinado, confirmarAssinaturaGovbr, descartarContratoRecebido,
  cancelarContratoGovbr, etapaProposta, podeConverter, pareceAssinado,
} from "../src/lib/propostas.ts";

process.env.NFSE_CHAVE = "ab".repeat(32); // criptografia dos segredos sem arquivo de chave

function banco() {
  const db = abrirBanco(":memory:");
  const sis = (db.prepare(`SELECT id FROM sistemas WHERE area = 'escritorio' ORDER BY id LIMIT 1`).get() as { id: number } | undefined)?.id
    ?? Number(db.prepare(`INSERT INTO sistemas (slug, nome, area) VALUES ('esc', 'Escritório', 'escritorio')`).run().lastInsertRowid);
  return { db, sis };
}

/** ZapSign falsa: responde como a documentação (docs/zapsign/) e guarda os pedidos. */
function zapFalsa() {
  const pedidos: PedidoHttp[] = [];
  const docs = new Map<string, { status: string; signer: string; signed_at: string | null }>();
  let n = 0;
  const t: Transporte = async (p) => {
    pedidos.push(p);
    if (p.cabecalhos.Authorization !== "Bearer tok-sandbox-123456") return { status: 401, corpo: `{"detail":"invalid token"}` };
    if (p.metodo === "POST" && p.url.endsWith("/docs/")) {
      const tok = `doc-${++n}-abcdef`;
      docs.set(tok, { status: "pending", signer: "new", signed_at: null });
      return { status: 200, corpo: JSON.stringify({ token: tok, status: "pending", signed_file: null,
        signers: [{ token: `sig-${n}`, sign_url: `https://app.zapsign.com.br/verificar/sig-${n}`, status: "new" }] }) };
    }
    const m = /\/docs\/([\w-]+)\/$/.exec(p.url);
    if (p.metodo === "GET" && m) {
      const d = docs.get(m[1]);
      if (!d) return { status: 404, corpo: "{}" };
      return { status: 200, corpo: JSON.stringify({ token: m[1], status: d.status, signed_file: d.status === "signed" ? "https://zapsign.s3.amazonaws.com/assinado.pdf" : null,
        signers: [{ status: d.signer, signed_at: d.signed_at, sign_url: "https://app.zapsign.com.br/verificar/x" }] }) };
    }
    if (p.metodo === "POST" && p.url.endsWith("/refuse/")) {
      const b = JSON.parse(p.corpo!);
      const d = docs.get(b.doc_token);
      if (!d) return { status: 404, corpo: "{}" };
      if (d.status === "signed") return { status: 403, corpo: `{"detail":"document_already_signed"}` };
      d.status = "refused";
      return { status: 200, corpo: `{"message":"ok"}` };
    }
    return { status: 404, corpo: "{}" };
  };
  return { t, pedidos, docs };
}

const base = (sis: number) => ({
  nome: "Maria Souza Comércio", documento: "12.345.678/0001-95", email: "maria@exemplo.test", telefone: "(27) 99999-0000", regime: "simples",
  sistema_id: sis, plano: "Simples completo", valor_centavos: 45000, ciclo: "mensal" as const, dia_vencimento: 10, escopo: "Contabilidade e folha até 3 funcionários.",
  valida_ate: "2026-12-20",
});

test("proposta: criar, link público sem dados internos, aceite único e vencimento", () => {
  const { db, sis } = banco();
  assert.throws(() => criarProposta(db, { ...base(sis), valor_centavos: 0 }, "Ana"), /valor/);
  assert.throws(() => criarProposta(db, { ...base(sis), sistema_id: 9999 }, "Ana"), /sistema/);
  const { id, token } = criarProposta(db, base(sis), "Ana");
  assert.match(token, /^[\w-]{32}$/);
  const pub = propostaPublica(db, token, "2026-12-05")!;
  assert.equal(pub.situacao, "aberta");
  assert.ok(!("documento" in pub) && !("email" in pub) && !("telefone" in pub)); // nada interno no link
  assert.equal(propostaPublica(db, "x".repeat(32), "2026-12-05"), null);
  assert.equal(propostaPublica(db, "../../etc", "2026-12-05"), null);

  assert.throws(() => aceitarProposta(db, token, "Ma", null, "2026-12-05"), /nome completo/);
  assert.throws(() => aceitarProposta(db, token, "Maria Souza", null, "2026-12-21"), /venceu/);
  aceitarProposta(db, token, "Maria Souza", "203.0.113.9", "2026-12-05");
  assert.throws(() => aceitarProposta(db, token, "Maria Souza", null, "2026-12-05"), /respondida/);
  const p = proposta(db, id)!;
  assert.equal(p.status, "aceita");
  assert.equal(p.aceite_nome, "Maria Souza");
  assert.equal(p.aceite_ip, "203.0.113.9");
  assert.equal(p.documento, "12345678000195");
  assert.equal(propostaPublica(db, token, "2026-12-05")!.situacao, "aceita");

  const b = criarProposta(db, { ...base(sis), valida_ate: "2026-12-01" }, "Ana");
  assert.equal(listaPropostas(db, "2026-12-05").find((l) => l.id === b.id)!.etapa, "Vencida sem aceite");
  const c = criarProposta(db, base(sis), "Ana");
  recusarPropostaPublica(db, c.token);
  assert.equal(proposta(db, c.id)!.status, "recusada");
  assert.ok(!listaPropostas(db, "2026-12-05").some((l) => l.id === c.id)); // encerrada sai da lista
  assert.ok(listaPropostas(db, "2026-12-05", { encerradas: true }).some((l) => l.id === c.id));

  const msg = mensagemProposta(proposta(db, b.id)!, "https://central.test/p/abc", "Escritório Teste");
  assert.match(msg, /^Olá, Maria! .*R\$\s?450,00 por mês\. Ela vale até 01\/12\/2026\. .*https:\/\/central\.test\/p\/abc$/);
});

test("ZapSign: token criptografado por ambiente, começa no sandbox, pedidos como na documentação", async () => {
  const { db, sis } = banco();
  assert.equal(lerAssinatura(db).ambiente, "sandbox");
  assert.equal(lerAssinatura(db).provedor, "govbr"); // padrão: gov.br (gratuito)
  assert.equal(provedorAssinatura(db), null); // não conectado
  assert.throws(() => guardarTokenAssinatura(db, "sandbox", "curto"), /token/);
  guardarTokenAssinatura(db, "sandbox", " tok-sandbox-123456 ");
  const bruto = db.prepare(`SELECT token_cifrado FROM assinatura_tokens`).get() as { token_cifrado: Uint8Array };
  assert.ok(!Buffer.from(bruto.token_cifrado).toString("latin1").includes("tok-sandbox")); // nunca em texto puro
  assert.deepEqual(Object.keys(tokensAssinatura(db)), ["sandbox", "producao"]);
  assert.equal(tokensAssinatura(db).producao, null);

  gravarAssinatura(db, { provedor: "zapsign", ambiente: "producao", clausulas: "" });
  assert.equal(provedorAssinatura(db), null); // token do sandbox não vale em produção
  gravarAssinatura(db, { provedor: "zapsign", ambiente: "sandbox", clausulas: "1. Prazo indeterminado.\n2. Aviso de 30 dias para rescisão." });

  const z = zapFalsa();
  const prov = provedorAssinatura(db, z.t)!;
  const { id, token } = criarProposta(db, base(sis), "Ana");
  await assert.rejects(() => gerarContrato(db, id, prov, "sandbox", "2026-12-05"), /aceita/); // sem aceite, sem contrato
  aceitarProposta(db, token, "Maria Souza", null, "2026-12-05");

  const md = textoContrato(db, proposta(db, id)!);
  assert.match(md, /Contratante:\*\* Maria Souza Comércio \(CNPJ 12\.345\.678\/0001-95\)/);
  assert.match(md, /R\$\s?450,00 por mês/);
  assert.match(md, /## Condições\n\n1\. Prazo indeterminado\./);

  const p = await gerarContrato(db, id, prov, "sandbox", "2026-12-05");
  assert.equal(p.contrato_status, "pendente");
  assert.equal(p.contrato_link, "https://app.zapsign.com.br/verificar/sig-1");
  const ped = z.pedidos[0];
  assert.equal(ped.url, "https://sandbox.api.zapsign.com.br/api/v1/docs/");
  assert.equal(ped.cabecalhos.Authorization, "Bearer tok-sandbox-123456");
  const corpo = JSON.parse(ped.corpo!);
  assert.equal(corpo.markdown_text, md);
  assert.equal(corpo.disable_signer_emails, true);
  assert.equal(corpo.external_id, `proposta-${id}`);
  assert.equal(corpo.date_limit_to_sign, "2027-01-04");
  assert.deepEqual(corpo.signers, [{ name: "Maria Souza Comércio", lock_name: true, send_automatic_email: false, send_automatic_whatsapp: false,
    external_id: `proposta-${id}`, email: "maria@exemplo.test", phone_country: "55", phone_number: "27999990000" }]);
  await assert.rejects(() => gerarContrato(db, id, prov, "sandbox", "2026-12-05"), /já tem contrato/);
  assert.throws(() => converterProposta(db, id, { inicio: "2026-12-01", marcarObrigacoes: false }), /não foi assinado/);
  assert.throws(() => cancelarProposta(db, id), /Cancele o contrato/);
  assert.match(mensagemContrato(proposta(db, id)!, "Escritório"), /verificar\/sig-1$/);

  // situação: ainda pendente; depois assinado
  assert.equal((await atualizarContrato(db, id, prov, "sandbox")).situacao, "pendente");
  z.docs.get("doc-1-abcdef")!.status = "signed";
  z.docs.get("doc-1-abcdef")!.signed_at = "2026-12-06T14:30:00.000000Z";
  assert.equal((await atualizarContrato(db, id, prov, "sandbox")).situacao, "assinado");
  assert.equal(proposta(db, id)!.contrato_assinado_em, "2026-12-06 14:30:00");
  assert.equal(await linkContratoAssinado(db, id, prov, "sandbox"), "https://zapsign.s3.amazonaws.com/assinado.pdf");
  await assert.rejects(() => cancelarContrato(db, id, prov, "sandbox", "x"), /aguardando assinatura/);
  await assert.rejects(() => atualizarContrato(db, id, prov, "producao"), /sandbox/); // contrato preso ao ambiente em que nasceu
});

test("ZapSign: cancelar com confirmação, erros da documentação, gerar outro contrato", async () => {
  const { db, sis } = banco();
  guardarTokenAssinatura(db, "sandbox", "tok-sandbox-123456");
  gravarAssinatura(db, { ...lerAssinatura(db), provedor: "zapsign" });
  const z = zapFalsa();
  const prov = provedorAssinatura(db, z.t)!;
  const { id, token } = criarProposta(db, { ...base(sis), telefone: null, email: null }, "Ana");
  aceitarProposta(db, token, "Maria Souza", null, "2026-12-05");
  await gerarContrato(db, id, prov, "sandbox", "2026-12-05");
  const s = JSON.parse(z.pedidos[0].corpo!).signers[0];
  assert.ok(!("email" in s) && !("phone_number" in s));
  await cancelarContrato(db, id, prov, "sandbox", "Valor errado");
  const ref = z.pedidos.at(-1)!;
  assert.equal(ref.url, "https://sandbox.api.zapsign.com.br/api/v1/refuse/");
  assert.ok(ref.cabecalhos["User-Agent"]); // obrigatório no /refuse/
  assert.deepEqual(JSON.parse(ref.corpo!), { doc_token: "doc-1-abcdef", rejected_reason: "Valor errado", notify_signer: false });
  assert.equal(proposta(db, id)!.contrato_status, "cancelado");
  assert.throws(() => converterProposta(db, id, { inicio: "2026-12-01", marcarObrigacoes: false }), /cancelado/);
  await gerarContrato(db, id, prov, "sandbox", "2026-12-05"); // gera outro
  assert.equal(proposta(db, id)!.contrato_token, "doc-2-abcdef");

  // erros traduzidos
  const ruim = new ZapSign({ ambiente: "sandbox", token: "errado-000000", transporte: z.t });
  await assert.rejects(() => ruim.detalhar("doc-2-abcdef"), /não aceitou o token/);
  const fora = new ZapSign({ ambiente: "producao", token: "x", transporte: async () => ({ status: 402, corpo: "" }) });
  await assert.rejects(() => fora.detalhar("doc-2-abcdef"), /plano de API/);
  const rede = new ZapSign({ ambiente: "sandbox", token: "x", transporte: async () => { throw new Error("ECONNRESET"); } });
  await assert.rejects(() => rede.detalhar("doc-2-abcdef"), /Não foi possível falar com a ZapSign/);
  await assert.rejects(() => prov.detalhar("../x"), /inválido/);
  z.docs.get("doc-2-abcdef")!.status = "signed";
  await assert.rejects(() => prov.cancelar("doc-2-abcdef", "x"), /já foi assinado/);
  assert.equal(telefoneZapsign("+55 (27) 99999-0000"), "27999990000");
  assert.equal(telefoneZapsign("123"), null);
});

test("proposta vira cliente: cliente, assinatura, boas-vindas e obrigações num clique; reaproveita CPF/CNPJ", async () => {
  const { db, sis } = banco();
  db.prepare(`INSERT INTO clientes (nome, documento) VALUES ('Já existe', '11122233396')`).run();
  const cid0 = (db.prepare(`SELECT id FROM clientes WHERE documento = '11122233396'`).get() as { id: number }).id;
  db.prepare(`INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, ?, 'MEI', 15000, '2026-01-01')`).run(cid0, sis);

  // sem ZapSign: aceita já pode virar cliente
  const a = criarProposta(db, base(sis), "Ana");
  assert.throws(() => converterProposta(db, a.id, { inicio: "2026-12-01", marcarObrigacoes: true }), /aceita/);
  aceitarProposta(db, a.token, "Maria Souza", null, "2026-12-05");
  const r = converterProposta(db, a.id, { inicio: "2026-12-01", marcarObrigacoes: true });
  assert.equal(r.novoCliente, true);
  const ass = db.prepare(`SELECT plano, valor_centavos, ciclo, dia_vencimento, inicio FROM assinaturas WHERE cliente_id = ?`).get(r.clienteId) as Record<string, unknown>;
  assert.deepEqual({ ...ass }, { plano: "Simples completo", valor_centavos: 45000, ciclo: "mensal", dia_vencimento: 10, inicio: "2026-12-01" });
  assert.ok((db.prepare(`SELECT COUNT(*) AS n FROM onboarding_itens WHERE cliente_id = ?`).get(r.clienteId) as { n: number }).n > 0);
  assert.equal(proposta(db, a.id)!.status, "convertida");
  assert.equal(proposta(db, a.id)!.cliente_id, r.clienteId);
  assert.throws(() => converterProposta(db, a.id, { inicio: "2026-12-01", marcarObrigacoes: true }), /já foi criado/);

  const b = criarProposta(db, { ...base(sis), documento: "111.222.333-96", nome: "Outro nome" }, "Ana");
  aceitarProposta(db, b.token, "Fulano de Tal", null, "2026-12-05");
  const r2 = converterProposta(db, b.id, { inicio: "2026-12-01", marcarObrigacoes: false });
  assert.deepEqual(r2, { clienteId: cid0, novoCliente: false });
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM onboarding_itens WHERE cliente_id = ?`).get(cid0) as { n: number }).n, 0);

  assert.deepEqual(planosDaCentral(db).map((p) => [p.plano, p.valor_centavos, p.clientes]), [["MEI", 15000, 1], ["Simples completo", 45000, 2]]);
});

test("ZapSign: servidor de teste só vale no sandbox", async () => {
  const urls: string[] = [];
  const t: Transporte = async (p) => { urls.push(p.url); return { status: 200, corpo: `{"status":"pending","signers":[]}` }; };
  process.env.ZAPSIGN_SANDBOX_URL = "http://127.0.0.1:4599/";
  try {
    await new ZapSign({ ambiente: "sandbox", token: "x", transporte: t }).detalhar("doc-123456");
    await new ZapSign({ ambiente: "producao", token: "x", transporte: t }).detalhar("doc-123456");
  } finally { delete process.env.ZAPSIGN_SANDBOX_URL; }
  assert.deepEqual(urls, ["http://127.0.0.1:4599/docs/doc-123456/", "https://api.zapsign.com.br/api/v1/docs/doc-123456/"]);
});

test("lead fechado no funil → proposta → cliente, sem redigitar; sai da lista de Fechados", async () => {
  const { buscarFechados } = await import("../src/lib/fechados.ts");
  const { db, sis } = banco();
  const ct = Number(db.prepare(`INSERT INTO wa_contatos (chave, telefone, nome, tipo, etapa) VALUES ('k', '5527999990000', 'Maria', 'novo', 'fechado')`).run().lastInsertRowid), lead = `wa:${ct}`;
  const { id, token } = criarProposta(db, { ...base(sis), lead_zapflow: lead }, "Ana");
  assert.deepEqual([...propostasPorLead(db, "2026-12-05").entries()], [[lead, { id, etapa: "Aguardando aceite" }]]);
  assert.equal(buscarFechados(db).leads[0].id, lead);
  aceitarProposta(db, token, "Maria Souza", null, "2026-12-05");
  const r = converterProposta(db, id, { inicio: "2026-12-01", marcarObrigacoes: false, usuario: "Ana" });
  const l = db.prepare(`SELECT tipo, cliente_id, etapa FROM wa_contatos WHERE id = ?`).get(ct) as Record<string, unknown>;
  assert.deepEqual({ ...l }, { tipo: "cliente", cliente_id: r.clienteId, etapa: "fechado" });
  assert.equal(buscarFechados(db).leads.length, 0);
  assert.equal(propostasPorLead(db, "2026-12-05").size, 0);
  const c = db.prepare(`SELECT nome, documento, telefone, email FROM clientes WHERE id = ?`).get(r.clienteId) as Record<string, unknown>;
  assert.deepEqual({ ...c }, { nome: "Maria Souza Comércio", documento: "12345678000195", telefone: "(27) 99999-0000", email: "maria@exemplo.test" });
});

/** Simula o que o assinador do ITI devolve: o PDF original com uma atualização incremental que traz o dicionário de assinatura. */
const assinar = (pdf: Buffer) => Buffer.concat([pdf, Buffer.from(
  "\n99 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange [0 100 200 300] /Contents <00> >>\nendobj\n%%EOF\n", "latin1")]);

test("gov.br: gera o PDF, o cliente devolve assinado pelo link, você confere e cria o cliente", () => {
  const { db, sis } = banco();
  const { id, token } = criarProposta(db, base(sis), "Ana");
  assert.throws(() => gerarContratoGovbr(db, id), /aceita/);
  aceitarProposta(db, token, "Maria Souza", null, "2026-12-05");
  assert.equal(propostaPublica(db, token, "2026-12-05")!.contrato, null);

  const p = gerarContratoGovbr(db, id);
  assert.equal(p.contrato_provedor, "govbr");
  assert.equal(etapaProposta(p, "2026-12-05"), "Aguardando o contrato assinado");
  assert.equal(podeConverter(p), false);
  assert.ok(!("contrato_pdf" in p)); // a lista e a proposta não carregam os PDFs
  const original = pdfDoContrato(db, id, "original")!;
  assert.equal(original.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.deepEqual(pdfContratoPublico(db, token)!.pdf, original);
  assert.equal(pdfContratoPublico(db, "x".repeat(30)), null);
  assert.equal(propostaPublica(db, token, "2026-12-05")!.contrato, "assinar");
  assert.throws(() => gerarContratoGovbr(db, id), /andamento/);
  assert.match(mensagemContrato(p, "Escritório Teste", "https://central.test/p/abc"), /https:\/\/central\.test\/p\/abc .*assinador\.iti\.br/);

  // arquivo errado: sem assinatura, ou não PDF
  assert.throws(() => receberContratoAssinado(db, token, original), /não parece um PDF assinado/);
  assert.throws(() => receberContratoAssinado(db, token, Buffer.from("olá".repeat(100))), /não parece/);
  assert.throws(() => confirmarAssinaturaGovbr(db, id, "Ana"), /ainda não enviou/);

  // assinou outro documento: recebe, mas marca que não é o mesmo arquivo
  const outro = assinar(Buffer.from("%PDF-1.4\n" + "x".repeat(200)));
  assert.deepEqual(receberContratoAssinado(db, token, outro), { id, mesmoDocumento: false });
  descartarContratoRecebido(db, id);
  assert.equal(proposta(db, id)!.contrato_recebido_em, null);
  assert.equal(pdfDoContrato(db, id, "assinado"), null);

  const assinado = assinar(original);
  assert.ok(pareceAssinado(assinado));
  assert.deepEqual(receberContratoAssinado(db, token, assinado), { id, mesmoDocumento: true });
  const r = proposta(db, id)!;
  assert.equal(etapaProposta(r, "2026-12-05"), "Contrato assinado recebido: conferir");
  assert.equal(r.contrato_status, "pendente"); // não vira assinado sozinho
  assert.equal(podeConverter(r), false);
  assert.equal(propostaPublica(db, token, "2026-12-05")!.contrato, "recebido");
  assert.deepEqual(pdfDoContrato(db, id, "assinado"), assinado);

  confirmarAssinaturaGovbr(db, id, "Ana");
  const c = proposta(db, id)!;
  assert.equal(c.contrato_status, "assinado");
  assert.equal(c.contrato_conferido_por, "Ana");
  assert.ok(podeConverter(c));
  assert.equal(propostaPublica(db, token, "2026-12-05")!.contrato, "assinado");
  assert.throws(() => receberContratoAssinado(db, token, assinado), /não está mais aguardando/);
  assert.throws(() => cancelarContratoGovbr(db, id), /aguardando assinatura/);
  converterProposta(db, id, { inicio: "2026-12-01", marcarObrigacoes: false });
});

test("gov.br: cancelar o contrato (só na Central) e gerar outro; tamanho máximo", () => {
  const { db, sis } = banco();
  const { id, token } = criarProposta(db, base(sis), "Ana");
  aceitarProposta(db, token, "Maria Souza", null, "2026-12-05");
  gerarContratoGovbr(db, id);
  assert.throws(() => cancelarProposta(db, id), /Cancele o contrato/);
  cancelarContratoGovbr(db, id);
  assert.equal(pdfContratoPublico(db, token), null); // o link deixa de oferecer o PDF
  assert.throws(() => receberContratoAssinado(db, token, assinar(Buffer.from("%PDF-1.4\n" + "x".repeat(200)))), /não está mais aguardando/);
  assert.equal(podeConverter(proposta(db, id)!), false);
  gerarContratoGovbr(db, id); // gera outro
  assert.throws(() => receberContratoAssinado(db, token, assinar(Buffer.alloc(9 * 1024 * 1024, 0x25))), /grande demais/);
});
