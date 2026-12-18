import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { abrirBanco } from "../src/lib/db.ts";
import {
  SiteLinks, buscarRespostas, canalDoSite, itemProposta, prefixoLink, publicarPesquisas, publicarPropostas,
  type CanalLinks, type ItemPublico, type RespostaSite,
} from "../src/lib/links-publicos.ts";
import { itensMeuDia } from "../src/lib/meu-dia.ts";
import { prepararLote, pesquisasDo } from "../src/lib/nps.ts";
import {
  aceitarProposta, criarProposta, gerarContratoGovbr, pdfDoContrato, proposta, receberContratoAssinado,
} from "../src/lib/propostas.ts";

process.env.NFSE_CHAVE = "ab".repeat(32);

function banco() {
  const db = abrirBanco(":memory:");
  const sis = (db.prepare(`SELECT id FROM sistemas WHERE area = 'escritorio' ORDER BY id LIMIT 1`).get() as { id: number }).id;
  return { db, sis };
}
const base = (sis: number) => ({ nome: "Maria Souza Comércio", documento: "12.345.678/0001-95", email: "maria@exemplo.test", telefone: "(27) 99999-0000",
  regime: "sn", sistema_id: sis, plano: "Simples completo", valor_centavos: 45000, ciclo: "mensal" as const, dia_vencimento: 10,
  escopo: "Contabilidade e fiscal", valida_ate: "2026-12-20" });
const assinar = (pdf: Buffer) => Buffer.concat([pdf, Buffer.from(
  "\n99 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange [0 1 2 3] /Contents <00> >>\nendobj\n%%EOF\n", "latin1")]);

/** Site simulado em memória, com o mesmo comportamento do central.php/link.php. */
function siteFalso() {
  const links = new Map<string, ItemPublico>();
  const respostas: RespostaSite[] = [];
  let n = 0;
  const canal: CanalLinks = {
    async publicar(itens) { for (const i of itens) links.set(i.token, { ...i, pdf: i.pdf === undefined ? links.get(i.token)?.pdf : i.pdf }); },
    async remover(tokens) { for (const t of tokens) links.delete(t); },
    async respostas() { return respostas.map((r) => ({ ...r })); },
    async confirmar(ids) { for (const id of ids) { const i = respostas.findIndex((r) => r.id === id); if (i >= 0) respostas.splice(i, 1); } },
  };
  const responder = (token: string, tipo: string, dados: Record<string, unknown>, arquivo: Buffer | null = null, criado = "2026-12-06T13:00:00Z") =>
    respostas.push({ id: ++n, token, tipo, dados, arquivo, ip: "200.1.2.3", criado });
  return { canal, links, respostas, responder };
}

function conectarSite(db: ReturnType<typeof abrirBanco>) {
  db.prepare(`UPDATE sistemas SET api_url = ?, api_token = 'tok-site-123' WHERE slug = 'portal'`)
    .run("https://escritorio.test/api/central.php?sistema=portal&recurso={recurso}");
}

test("links: sem site, link local; com site, link pelo site", () => {
  const { db } = banco();
  assert.deepEqual(prefixoLink(db, "p", "http://localhost:3000/"), { prefixo: "http://localhost:3000/p/", externo: false });
  assert.equal(canalDoSite(db), null);
  conectarSite(db);
  assert.deepEqual(prefixoLink(db, "s", "http://localhost:3000"), { prefixo: "https://escritorio.test/api/link.php?t=", externo: true });
  assert.ok(canalDoSite(db) instanceof SiteLinks);
});

test("links: o site só recebe o que o cliente pode ver; o PDF vai e sai na hora certa", async () => {
  const { db, sis } = banco();
  const s = siteFalso();
  const { id, token } = criarProposta(db, base(sis), "Ana");
  assert.equal(await publicarPropostas(db, s.canal, [id], "2026-12-05"), 1);
  const pub = s.links.get(token)!;
  const texto = JSON.stringify(pub.dados);
  assert.ok(!texto.includes("12345678000195") && !texto.includes("maria@") && !texto.includes("99999")); // sem documento, e-mail ou telefone
  assert.equal(pub.dados.situacao, "aberta");
  assert.equal(pub.pdf, null);
  assert.ok(proposta(db, id)!.link_publicado_em);
  assert.equal(await publicarPropostas(db, null, [id], "2026-12-05"), 0); // sem site, nada

  aceitarProposta(db, token, "Maria Souza", null, "2026-12-05");
  gerarContratoGovbr(db, id);
  await publicarPropostas(db, s.canal, [id], "2026-12-05");
  assert.equal(s.links.get(token)!.dados.contrato, "assinar");
  assert.deepEqual(s.links.get(token)!.pdf, pdfDoContrato(db, id, "original"));
  receberContratoAssinado(db, token, assinar(pdfDoContrato(db, id, "original")!));
  assert.equal(itemProposta(db, id, "2026-12-05")!.pdf, null); // recebido: o PDF sai do site
});

test("links: aceite, contrato e nota voltam do site; respostas inválidas não quebram e saem do site", async () => {
  const { db, sis } = banco();
  const s = siteFalso();
  const a = criarProposta(db, base(sis), "Ana");
  const b = criarProposta(db, { ...base(sis), nome: "Outro" }, "Ana");
  await publicarPropostas(db, s.canal, [a.id, b.id], "2026-12-05");

  // aceite feito no dia 06 (válido); a Central só busca no dia 25, depois do vencimento: vale a data da resposta
  s.responder(a.token, "aceite", { nome: "Maria Souza" }, null, "2026-12-06T13:00:00Z");
  s.responder(b.token, "recusa", {});
  s.responder(b.token, "aceite", { nome: "Fulano" }); // depois da recusa: não vale
  s.responder("x".repeat(30), "aceite", { nome: "Fulano" }); // token que não existe
  const r = await buscarRespostas(db, s.canal, "2026-12-25");
  assert.equal(r.aplicadas, 2);
  assert.equal(r.erros.length, 2);
  assert.equal(s.respostas.length, 0); // tudo lido sai do site
  const pa = proposta(db, a.id)!;
  assert.equal(pa.status, "aceita");
  assert.equal(pa.aceite_nome, "Maria Souza");
  assert.equal(pa.aceite_ip, "200.1.2.3");
  assert.equal(proposta(db, b.id)!.status, "recusada");
  assert.equal(s.links.get(b.token)!.dados.situacao, "encerrada"); // o site passa a mostrar o que vale

  // contrato assinado volta e espera a conferência
  gerarContratoGovbr(db, a.id);
  await publicarPropostas(db, s.canal, [a.id], "2026-12-25");
  s.responder(a.token, "contrato", {}, assinar(pdfDoContrato(db, a.id, "original")!));
  s.responder(a.token, "contrato", {}, Buffer.from("não é pdf"));
  const r2 = await buscarRespostas(db, s.canal, "2026-12-25");
  assert.equal(r2.aplicadas, 1);
  assert.match(r2.erros[0], /não parece um PDF assinado/);
  assert.equal(proposta(db, a.id)!.contrato_status, "pendente");
  assert.ok(proposta(db, a.id)!.contrato_recebido_em);
  assert.equal(proposta(db, a.id)!.contrato_mesmo_documento, 1);
  assert.equal(s.links.get(a.token)!.dados.contrato, "recebido");

  // pesquisa de satisfação
  const cid = Number(db.prepare(`INSERT INTO clientes (nome, documento) VALUES ('Cliente NPS', '11122233396')`).run().lastInsertRowid);
  db.prepare(`INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, dia_vencimento, inicio) VALUES (?, ?, 'X', 100, 'mensal', 10, '2026-01-01')`).run(cid, sis);
  prepararLote(db, "2026-T4", "Ana");
  const ps = pesquisasDo(db, "2026-T4");
  assert.equal(await publicarPesquisas(db, s.canal, ps.map((p) => p.id)), ps.length);
  const itNps = s.links.get(ps[0].token)!;
  assert.deepEqual(Object.keys(itNps.dados).sort(), ["cor", "escritorio", "respondida"]); // nem o nome do cliente vai
  s.responder(ps[0].token, "nps", { nota: 9, comentario: "Ótimo" });
  await buscarRespostas(db, s.canal, "2026-12-25");
  assert.deepEqual({ ...db.prepare(`SELECT nota, comentario, resposta_por FROM nps_pesquisas WHERE id = ?`).get(ps[0].id) as object },
    { nota: 9, comentario: "Ótimo", resposta_por: "link" });
});

/* ------------- o PHP de verdade do site (site/api), com SQLite no lugar do MySQL ------------- */

const temPhp = spawnSync("php", ["-r", "echo extension_loaded('pdo_sqlite') ? 1 : 0;"], { encoding: "utf8" }).stdout === "1";

test("site de verdade (PHP): publicar, cliente aceita e devolve o contrato, Central busca", { skip: !temPhp && "PHP com pdo_sqlite não instalado" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-"));
  const api = path.join(dir, "api");
  fs.mkdirSync(api);
  // só os arquivos novos: o central.php do site em produção é outro e não tem os links
  for (const f of ["central-links-api.php", "central-links.php", "link.php"]) fs.copyFileSync(path.join("site", "api", f), path.join(api, f));
  fs.writeFileSync(path.join(api, "central.php"), `<?php http_response_code(400); echo '{"error":"Ação inválida"}';`);
  fs.writeFileSync(path.join(api, "config.php"), `<?php function getDB(){ static $d; if(!$d){ $d = new PDO('sqlite:${dir}/site.db'); $d->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION); $d->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);} return $d; }`);
  fs.writeFileSync(path.join(api, "central-config.php"), `<?php define('CENTRAL_URL',''); define('CENTRAL_TOKEN',' tok-site-123\n'); define('CENTRAL_SSO_SECRET','');`);
  const porta = 4600 + Math.floor(Math.random() * 300);
  const php = spawn("php", ["-S", `127.0.0.1:${porta}`, "-t", dir], { stdio: "ignore" });
  const B = `http://127.0.0.1:${porta}`;
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(`${B}/api/link.php`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    const { db, sis } = banco();
    db.prepare(`UPDATE sistemas SET api_url = ?, api_token = 'tok-site-123' WHERE slug = 'portal'`).run(`${B}/api/central.php?sistema=portal&recurso={recurso}`);
    const canal = canalDoSite(db)!;
    assert.equal(canal instanceof SiteLinks && canal.api, `${B}/api/central-links-api.php`);
    await assert.rejects(() => new SiteLinks({ api: `${B}/api/central-links-api.php`, token: "errado-123" }).respostas(), /recusou o token/);
    await assert.rejects(() => new SiteLinks({ api: `${B}/api/nao-existe.php`, token: "tok-site-123" }).respostas(), /Falta o api\/central-links-api.php/);

    const { id, token } = criarProposta(db, { ...base(sis), valida_ate: "2099-12-31" }, "Ana");
    await publicarPropostas(db, canal, [id], "2026-12-05");
    const { prefixo } = prefixoLink(db, "p", "http://localhost:3000");
    const pagina = await (await fetch(`${prefixo}${token}`)).text();
    assert.match(pagina, /Proposta para Maria Souza Comércio/);
    assert.match(pagina, /R\$ 450,00/);
    assert.ok(!pagina.includes("12345678000195"));
    assert.match(await (await fetch(`${B}/api/link.php?t=${"y".repeat(30)}`)).text(), /Link não encontrado/);

    // o cliente aceita pelo site (computador da Central "desligado": nada aqui é chamado)
    const sem = await fetch(`${prefixo}${token}`, { method: "POST", body: new URLSearchParams({ t: token, acao: "aceitar", nome: "Maria Souza" }), redirect: "manual" });
    assert.match(decodeURIComponent(sem.headers.get("location") ?? ""), /Marque que leu/);
    const ok = await fetch(`${prefixo}${token}`, { method: "POST", body: new URLSearchParams({ t: token, acao: "aceitar", nome: "Maria Souza", concordo: "sim" }), redirect: "manual" });
    assert.match(ok.headers.get("location") ?? "", /ok=1/);
    assert.match(await (await fetch(`${prefixo}${token}&ok=1`)).text(), /Obrigado! Proposta aceita/);

    let r = await buscarRespostas(db, canal, "2026-12-05");
    assert.equal(r.aplicadas, 1);
    assert.equal(proposta(db, id)!.status, "aceita");
    assert.equal(proposta(db, id)!.aceite_ip, "127.0.0.1");
    assert.equal((await canal.respostas()).length, 0); // confirmadas: saíram do site

    // contrato: publicar com o PDF, o cliente baixa, assina e devolve
    gerarContratoGovbr(db, id);
    await publicarPropostas(db, canal, [id], "2026-12-05");
    const baixado = Buffer.from(await (await fetch(`${prefixo}${token}&pdf=1`)).arrayBuffer());
    assert.deepEqual(baixado, pdfDoContrato(db, id, "original"));

    // B3: passo a passo com desenhos e o pedido de ajuda pelo site
    let pag = await (await fetch(`${prefixo}${token}`)).text();
    assert.match(pag, /assinador\.iti\.br/);
    assert.equal((pag.match(/<svg /g) ?? []).length, 4);
    assert.match(pag, /Não use “Imprimir”/);
    assert.match(pag, /Tive dificuldade \/ prefiro assinar de outro jeito/);
    const pedir = (dados: Record<string, string>) => fetch(`${prefixo}${token}`, { method: "POST", body: new URLSearchParams({ t: token, acao: "ajuda", ...dados }), redirect: "manual" });
    assert.match(decodeURIComponent((await pedir({ motivo: "inventado" })).headers.get("location") ?? ""), /Escolha o motivo/);
    assert.match((await pedir({ motivo: "conta", comentario: "Minha conta é bronze" })).headers.get("location") ?? "", /ajuda=1/);
    pag = await (await fetch(`${prefixo}${token}`)).text();
    assert.match(pag, /Recebemos seu pedido de ajuda/);
    assert.ok(!pag.includes("Pedir ajuda ao escritório"));
    assert.match((await pedir({ motivo: "outro" })).headers.get("location") ?? "", /ajuda=1/); // repetido: não grava de novo
    r = await buscarRespostas(db, canal, "2026-12-05");
    assert.equal(r.aplicadas, 1);
    assert.equal(proposta(db, id)!.contrato_ajuda_motivo, "Não tenho conta gov.br prata ou ouro: Minha conta é bronze");
    assert.ok(itensMeuDia(db, "2026-12-05").some((i) => i.chave === `ajuda${id}` && i.grupo === "Propostas"));
    const enviar = (arq: Buffer) => {
      const fd = new FormData();
      fd.set("t", token); fd.set("acao", "contrato"); fd.set("arquivo", new Blob([new Uint8Array(arq)], { type: "application/pdf" }), "assinado.pdf");
      return fetch(`${prefixo}${token}`, { method: "POST", body: fd, redirect: "manual" });
    };
    assert.match(decodeURIComponent((await enviar(baixado)).headers.get("location") ?? ""), /não parece um PDF assinado/);
    assert.match((await enviar(assinar(baixado))).headers.get("location") ?? "", /enviado=1/);
    r = await buscarRespostas(db, canal, "2026-12-05");
    assert.equal(r.aplicadas, 1);
    assert.equal(proposta(db, id)!.contrato_mesmo_documento, 1);
    assert.match(await (await fetch(`${prefixo}${token}`)).text(), /Contrato assinado recebido/);
    assert.equal((await fetch(`${prefixo}${token}&pdf=1`)).status, 404); // o PDF saiu do site
    // sem o central-config.php: erro que diz o que falta (e não um 401 mudo)
    fs.rmSync(path.join(api, "central-config.php"));
    await assert.rejects(() => canal.respostas(), /Falta o central-config.php/);
  } finally {
    php.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
