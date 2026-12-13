/**
 * API oficial da Meta no ZapFlow, com um servidor falso no lugar de graph.facebook.com.
 * Formatos conforme a documentação oficial (Messages API, Media, message_templates, smb_app_data, webhooks).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Módulos do ZapFlow (JavaScript puro): import dinâmico, sem tipos. */
const zf = (nome: string) => import(`../zapflow/server/${nome}.mjs`);

type Chamada = { metodo: string; caminho: string; query: URLSearchParams; corpo: Buffer; auth: string; tipo: string };
const chamadas: Chamada[] = [];
let responder: (c: Chamada) => { status?: number; json?: unknown; bin?: Buffer } = () => ({ json: {} });
let servidor: http.Server;
let base = "";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let M: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let R: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let dbz: any;

before(async () => {
  servidor = http.createServer((req, res) => {
    const partes: Buffer[] = [];
    req.on("data", (d) => partes.push(d));
    req.on("end", () => {
      const u = new URL(req.url || "/", "http://x");
      const c: Chamada = { metodo: req.method || "", caminho: u.pathname, query: u.searchParams, corpo: Buffer.concat(partes), auth: String(req.headers.authorization || ""), tipo: String(req.headers["content-type"] || "") };
      chamadas.push(c);
      const r = responder(c);
      if (r.bin) { res.writeHead(200, { "Content-Type": "application/pdf" }); res.end(r.bin); return; }
      res.writeHead(r.status || 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", () => ok()));
  base = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
  process.env.META_GRAPH_URL = base;
  process.env.ZAPFLOW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "zf-meta-"));
  M = await zf("meta-cloud");
  R = await zf("meta-routes");
  dbz = (await zf("db")).db;
});
after(() => servidor.close());

const cfg = { phoneNumberId: "106540352242922", wabaId: "102290129340398", token: "EAAteste", appId: "236484624622562", appSecret: "segredo-do-app" };
const ok = (id = "wamid.X1") => ({ json: { messaging_product: "whatsapp", contacts: [{ input: "x", wa_id: "x" }], messages: [{ id }] } });
const jsonDe = (c: Chamada) => JSON.parse(c.corpo.toString("utf8"));

test("Meta: janela fechada e sem modelo não chama a Meta e diz o que falta", async () => {
  chamadas.length = 0;
  const r = await M.enviarMeta(cfg, { telefone: "5511988880001", texto: "Oi", tipo: "cobranca" });
  assert.equal(r.sent, false);
  assert.match(r.reason, /janela de 24 h.*modelo.*cobrança/);
  assert.equal(chamadas.length, 0);
});

test("Meta: dentro da janela de 24 h envia texto livre", async () => {
  chamadas.length = 0;
  M.registrarRecebida("5511988880002");
  responder = () => ok("wamid.T1");
  const r = await M.enviarMeta(cfg, { telefone: "+55 11 98888-0002", texto: "Bom dia", tipo: "geral" });
  assert.equal(r.sent, true);
  assert.equal(chamadas[0].caminho, `/v27.0/${cfg.phoneNumberId}/messages`);
  assert.equal(chamadas[0].auth, "Bearer EAAteste");
  assert.deepEqual(jsonDe(chamadas[0]), { messaging_product: "whatsapp", recipient_type: "individual", to: "5511988880002", type: "text", text: { preview_url: false, body: "Bom dia" } });
  assert.equal(M.ultimoStatusDoContato("5511988880002").status, "enviando");
});

test("Meta: a janela reconhece o número com e sem o 9º dígito", () => {
  M.registrarRecebida("551188880003"); // wa_id sem o 9
  assert.equal(M.janelaAberta("5511988880003"), true);
  assert.equal(M.janelaAberta("5511988889999"), false);
});

test("Meta: fora da janela usa o modelo escolhido com as variáveis da Central", async () => {
  chamadas.length = 0;
  M.salvarModelo("cobranca", { nome: "cobranca_honorarios", idioma: "pt_BR", variaveis: ["primeiro_nome", "competencia", "valor", "vencimento"] });
  responder = () => ok("wamid.M1");
  const dados = { nome: "Maria da Silva", competencia: "novembro de 2026", valor: "R$ 450,00", vencimento: "10/12/2026" };
  const r = await M.enviarMeta(cfg, { telefone: "5511977770001", texto: "texto livre", tipo: "cobranca", dados });
  assert.equal(r.sent, true);
  assert.equal(r.viaModelo, "cobranca_honorarios");
  const b = jsonDe(chamadas[0]);
  assert.equal(b.type, "template");
  assert.deepEqual(b.template, {
    name: "cobranca_honorarios", language: { code: "pt_BR" },
    components: [{ type: "body", parameters: ["Maria", "novembro de 2026", "R$ 450,00", "10/12/2026"].map((text) => ({ type: "text", text })) }],
  });
  // falta um dado: não envia
  chamadas.length = 0;
  const r2 = await M.enviarMeta(cfg, { telefone: "5511977770001", tipo: "cobranca", dados: { nome: "Maria" } });
  assert.equal(r2.sent, false);
  assert.match(r2.reason, /Falta "Competência/);
  assert.equal(chamadas.length, 0);
});

test("Meta: erro 131047 com a janela que parecia aberta cai no modelo", async () => {
  chamadas.length = 0;
  M.registrarRecebida("5511966660001");
  responder = (c) => (c.caminho.endsWith("/messages") && jsonDe(c).type === "text"
    ? { status: 400, json: { error: { code: 131047, message: "Re-engagement message" } } } : ok("wamid.M2"));
  const r = await M.enviarMeta(cfg, { telefone: "5511966660001", texto: "Oi", tipo: "cobranca", dados: { nome: "Ana", competencia: "x", valor: "y", vencimento: "z" } });
  assert.equal(r.sent, true);
  assert.deepEqual(chamadas.map((c) => jsonDe(c).type), ["text", "template"]);
});

test("Meta: PDF fora da janela sobe o arquivo e vai no cabeçalho do modelo", async () => {
  chamadas.length = 0;
  M.salvarModelo("boleto", { nome: "boleto_honorarios", idioma: "pt_BR", variaveis: ["primeiro_nome"], documento: true });
  responder = (c) => (c.caminho.endsWith("/media") ? { json: { id: "1013859600285441" } } : ok("wamid.D1"));
  const pdf = Buffer.from("%PDF-1.4 boleto");
  const r = await M.enviarMeta(cfg, { telefone: "5511955550001", texto: "Segue", tipo: "boleto", dados: { nome: "João" }, documento: { buffer: pdf, nome: "boleto-7.pdf" } });
  assert.equal(r.sent, true);
  assert.equal(chamadas[0].caminho, `/v27.0/${cfg.phoneNumberId}/media`);
  assert.match(chamadas[0].tipo, /multipart\/form-data/);
  const form = chamadas[0].corpo.toString("latin1");
  assert.match(form, /name="messaging_product"\r\n\r\nwhatsapp/);
  assert.match(form, /name="file"; filename="boleto-7.pdf"/);
  assert.ok(form.includes("%PDF-1.4 boleto"));
  const t = jsonDe(chamadas[1]).template;
  assert.deepEqual(t.components[0], { type: "header", parameters: [{ type: "document", document: { id: "1013859600285441", filename: "boleto-7.pdf" } }] });
  // modelo sem cabeçalho de documento: recusa antes de chamar a Meta
  chamadas.length = 0;
  M.salvarModelo("nota", { nome: "so_texto", idioma: "pt_BR", variaveis: [] });
  const r2 = await M.enviarMeta(cfg, { telefone: "5511955550001", tipo: "nota", documento: { buffer: pdf, nome: "n.pdf" } });
  assert.equal(r2.sent, false);
  assert.match(r2.reason, /cabeçalho de documento/);
  assert.equal(chamadas.length, 0);
});

test("Meta: PDF dentro da janela vai como documento com legenda", async () => {
  chamadas.length = 0;
  M.registrarRecebida("5511944440001");
  responder = (c) => (c.caminho.endsWith("/media") ? { json: { id: "555" } } : ok("wamid.D2"));
  const r = await M.enviarMeta(cfg, { telefone: "5511944440001", texto: "Sua nota", tipo: "nota", documento: { buffer: Buffer.from("%PDF-"), nome: "DANFSe-3.pdf" } });
  assert.equal(r.sent, true);
  assert.deepEqual(jsonDe(chamadas[1]).document, { id: "555", filename: "DANFSe-3.pdf", caption: "Sua nota" });
});

test("Meta: status real a partir de GET /{phone_number_id}", async () => {
  responder = () => ({ json: { id: cfg.phoneNumberId, display_phone_number: "+55 11 4000-0000", verified_name: "Escritório", platform_type: "CLOUD_API", is_on_biz_app: true } });
  let s = await M.verificarStatus(cfg);
  assert.equal(s.estado, "conectado");
  assert.equal(s.coexistencia, true);
  responder = () => ({ status: 401, json: { error: { code: 190, message: "Session has expired" } } });
  s = await M.verificarStatus(cfg);
  assert.equal(s.estado, "token_invalido");
  responder = () => ({ json: { id: cfg.phoneNumberId, platform_type: "ON_PREMISE" } });
  assert.equal((await M.verificarStatus(cfg)).estado, "nao_registrado");
  assert.equal((await M.verificarStatus({})).estado, "sem_configuracao");
});

test("Meta: cadastro com coexistência troca o código, inscreve o app e pede as duas sincronizações", async () => {
  chamadas.length = 0;
  responder = (c) => {
    if (c.caminho.endsWith("/oauth/access_token")) return { json: { access_token: "EAAnovo", token_type: "bearer" } };
    if (c.caminho.endsWith("/subscribed_apps")) return { json: { success: true } };
    return { json: { messaging_product: "whatsapp", request_id: "r1" } };
  };
  const r = await M.concluirCadastro({ appId: cfg.appId, appSecret: cfg.appSecret, code: "AQB", wabaId: cfg.wabaId, phoneNumberId: cfg.phoneNumberId, evento: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" });
  assert.equal(r.ok, true);
  assert.equal(r.token, "EAAnovo");
  assert.equal(chamadas[0].metodo, "GET");
  assert.equal(chamadas[0].query.get("client_secret"), cfg.appSecret);
  assert.equal(chamadas[0].query.get("code"), "AQB");
  assert.equal(chamadas[1].caminho, `/v27.0/${cfg.wabaId}/subscribed_apps`);
  assert.equal(chamadas[1].auth, "Bearer EAAnovo");
  assert.deepEqual(chamadas.slice(2).map((c) => jsonDe(c)), [
    { messaging_product: "whatsapp", sync_type: "smb_app_state_sync" },
    { messaging_product: "whatsapp", sync_type: "history" },
  ]);
  assert.ok(!chamadas.some((c) => c.caminho.endsWith("/register")), "coexistência não registra o número de novo");
  // número novo sem PIN: para e pede o PIN
  const r2 = await M.concluirCadastro({ appId: cfg.appId, appSecret: cfg.appSecret, code: "AQB", wabaId: cfg.wabaId, phoneNumberId: cfg.phoneNumberId, evento: "FINISH" });
  assert.equal(r2.ok, false);
  assert.equal(r2.precisaPin, true);
});

test("Meta: webhook trata mensagem, mídia, status, eco do celular, histórico e contatos", async () => {
  responder = (c) => {
    if (c.caminho === "/v27.0/MID1") return { json: { url: `${base}/arquivo/MID1`, mime_type: "application/pdf", id: "MID1" } };
    if (c.caminho === "/arquivo/MID1") return { bin: Buffer.from("%PDF-recebido") };
    return { json: {} };
  };
  const recebidas: { phone: string; text: string; meta: Record<string, unknown> }[] = [];
  const aoReceber = async (m: { phone: string; text: string; meta: Record<string, unknown> }) => { recebidas.push(m); };
  const meta = { display_phone_number: "15550783881", phone_number_id: cfg.phoneNumberId };
  const corpo = {
    object: "whatsapp_business_account",
    entry: [{ id: cfg.wabaId, changes: [
      { field: "messages", value: { messaging_product: "whatsapp", metadata: meta, contacts: [{ profile: { name: "Pedro" }, wa_id: "5511933330001" }],
        messages: [
          { from: "5511933330001", id: "wamid.IN1", timestamp: "1765600000", type: "text", text: { body: "Paguei" } },
          { from: "5511933330001", id: "wamid.IN2", timestamp: "1765600001", type: "document", document: { id: "MID1", filename: "comprovante.pdf", mime_type: "application/pdf" } },
        ] } },
      { field: "messages", value: { messaging_product: "whatsapp", metadata: meta,
        statuses: [{ id: "wamid.T1", status: "read", timestamp: "1765600002", recipient_id: "5511988880002" }] } },
      { field: "smb_message_echoes", value: { messaging_product: "whatsapp", metadata: meta,
        message_echoes: [{ from: "15550783881", to: "5511933330001", id: "wamid.ECO1", timestamp: "1765600003", type: "text", text: { body: "Recebido, obrigado" } }] } },
      { field: "history", value: { messaging_product: "whatsapp", metadata: meta,
        history: [{ metadata: { phase: 1, chunk_order: 1, progress: 55 }, threads: [{ id: "5511922220001", context: { wa_id: "5511922220001" }, messages: [
          { from: "5511922220001", from_user_id: "BR.1", id: "wamid.H1", timestamp: "1760000000", type: "text", text: { body: "Antigo do cliente" }, history_context: { status: "READ" } },
          { from: "15550783881", id: "wamid.H2", timestamp: "1760000100", type: "text", text: { body: "Antigo do escritório" }, history_context: { status: "READ" } },
        ] }] }] } },
      { field: "smb_app_state_sync", value: { messaging_product: "whatsapp", metadata: meta,
        state_sync: [{ type: "contact", contact: { full_name: "Lúcia Souza", first_name: "Lúcia", phone_number: "5511911110001" }, action: "add", metadata: { timestamp: "1765600004" } }] } },
    ] }],
  };
  const r = await M.processarWebhook(corpo, { cfg, aoReceber });
  assert.equal(r.mensagens, 2);
  assert.equal(r.midias, 1);
  assert.equal(r.status, 1);
  assert.equal(r.ecos, 1);
  assert.equal(r.historico, 2);
  assert.equal(r.contatos, 1);
  assert.equal(recebidas[0].text, "Paguei");
  assert.match(recebidas[1].text, /comprovante\.pdf/);
  const arq = String(recebidas[1].meta.arquivo);
  assert.equal(fs.readFileSync(path.join(M.MIDIA_DIR, arq), "utf8"), "%PDF-recebido");
  assert.equal(M.janelaAberta("5511933330001", 1765600000 * 1000 + 1000), true, "mensagem recebida abre a janela");
  assert.equal(M.janelaAberta("5511922220001"), false, "histórico não abre a janela");
  assert.equal(M.ultimoStatusDoContato("5511988880002").status, "read");
  const eco = dbz.prepare("SELECT sender, agent_name, body FROM messages WHERE json_extract(meta_json, '$.wamid') = 'wamid.ECO1'").get();
  assert.deepEqual({ ...eco }, { sender: "human", agent_name: "Celular (WhatsApp Business)", body: "Recebido, obrigado" });
  const h = dbz.prepare("SELECT sender FROM messages WHERE json_extract(meta_json, '$.wamid') IN ('wamid.H1','wamid.H2') ORDER BY created_at").all().map((x: { sender: string }) => x.sender);
  assert.deepEqual(h, ["client", "human"]);
  assert.ok(dbz.prepare("SELECT 1 FROM contacts WHERE name = 'Lúcia Souza'").get());
  // repetido (a Meta reenvia): não duplica
  const r2 = await M.processarWebhook(corpo, { cfg, aoReceber: async () => {} });
  assert.equal(r2.ecos + r2.historico, 0);
});

test("Meta: assinatura X-Hub-Signature-256 e fila do site", async () => {
  const corpoOk = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: { messages: [{ from: "5511900000001", id: "wamid.F1", timestamp: "1765600000", type: "text", text: { body: "Pela fila" } }] } }] }] });
  const sig = "sha256=" + crypto.createHmac("sha256", cfg.appSecret).update(corpoOk).digest("hex");
  assert.equal(M.assinaturaValida(cfg.appSecret, Buffer.from(corpoOk), sig), true);
  assert.equal(M.assinaturaValida(cfg.appSecret, Buffer.from(corpoOk + " "), sig), false);
  assert.equal(M.assinaturaValida("", Buffer.from(corpoOk), sig), false);

  const { salvarCamposConexao } = await zf("garimpo-system");
  salvarCamposConexao("whatsapp", "meta", { appSecret: cfg.appSecret, filaUrl: "https://site.exemplo/api/whatsapp-webhook.php", filaToken: "f".repeat(40) });
  const pedidos: { url: string; init?: RequestInit }[] = [];
  const falso = async (url: string, init?: RequestInit) => {
    pedidos.push({ url, init });
    if (url.endsWith("acao=fila")) return new Response(JSON.stringify({ data: [
      { id: 1, corpo: corpoOk, assinatura: sig, criado: "x" },
      { id: 2, corpo: corpoOk.replace("Pela fila", "Forjado"), assinatura: sig, criado: "x" },
    ] }), { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const recebidas: string[] = [];
  const r = await R.buscarFila(async (m: { text: string }) => { recebidas.push(m.text); }, falso);
  assert.equal(r.ok, true);
  assert.equal(r.invalidos, 1);
  assert.deepEqual(recebidas, ["Pela fila"]);
  assert.equal((pedidos[0].init?.headers as Record<string, string>).Authorization, `Bearer ${"f".repeat(40)}`);
  assert.deepEqual(JSON.parse(String(pedidos[1].init?.body)), { ids: [1, 2] });
});

test("Meta: link do botão de cadastro só com https e devolve só para a rede local", () => {
  const c = { appId: "123456", configId: "654321", cadastroUrl: "https://site.exemplo/whatsapp-cadastro/" };
  const u = new URL(R.linkCadastro(c, "http://127.0.0.1:4180"));
  assert.equal(u.searchParams.get("app"), "123456");
  assert.equal(u.searchParams.get("volta"), "http://127.0.0.1:4180");
  assert.equal(new URL(R.linkCadastro(c, "https://malicioso.exemplo")).searchParams.get("volta"), null);
  assert.equal(R.linkCadastro({ ...c, cadastroUrl: "http://site.exemplo/x" }, "http://127.0.0.1:4180"), null);
});

const temPhp = spawnSync("php", ["-r", "echo extension_loaded('pdo_sqlite') ? 1 : 0;"], { encoding: "utf8" }).stdout === "1";

test("site: whatsapp-webhook.php guarda o corpo cru da Meta e entrega só ao ZapFlow com token", { skip: !temPhp && "sem php/pdo_sqlite" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zf-site-"));
  const api = path.join(dir, "api");
  fs.mkdirSync(api);
  fs.copyFileSync(path.join("site", "api", "whatsapp-webhook.php"), path.join(api, "whatsapp-webhook.php"));
  fs.writeFileSync(path.join(api, "config.php"), `<?php function getDB(){ static $d; if(!$d){ $d = new PDO('sqlite:${dir}/site.db'); $d->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION); $d->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);} return $d; }`);
  const porta = 18000 + Math.floor(Math.random() * 1000);
  const php = spawn("php", ["-S", `127.0.0.1:${porta}`, "-t", dir], { stdio: "ignore" });
  const B = `http://127.0.0.1:${porta}/api/whatsapp-webhook.php`;
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(B); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    // sem zapflow-config.php: verificação recusada e fila diz o que falta
    assert.equal((await fetch(`${B}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=9`)).status, 403);
    assert.equal((await fetch(`${B}?acao=fila`, { headers: { Authorization: "Bearer x" } })).status, 503);
    fs.writeFileSync(path.join(api, "zapflow-config.php"), `<?php define('ZAPFLOW_VERIFY_TOKEN','verifica-123'); define('ZAPFLOW_FILA_TOKEN',' ${"f".repeat(40)}\n');`);
    const v = await fetch(`${B}?hub.mode=subscribe&hub.verify_token=verifica-123&hub.challenge=4242`);
    assert.equal(v.status, 200);
    assert.equal(await v.text(), "4242");
    assert.equal((await fetch(`${B}?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1`)).status, 403);
    const corpo = '{"object":"whatsapp_business_account","entry":[{"id":"1","changes":[]}],"acento":"ç"}';
    const sig = "sha256=" + crypto.createHmac("sha256", "qualquer").update(corpo).digest("hex");
    assert.equal((await fetch(B, { method: "POST", body: corpo })).status, 401, "sem assinatura não entra");
    assert.equal((await fetch(B, { method: "POST", body: corpo, headers: { "X-Hub-Signature-256": sig } })).status, 200);
    assert.equal((await fetch(`${B}?acao=fila`, { headers: { Authorization: "Bearer errado" } })).status, 401);
    const auth = { Authorization: `Bearer ${"f".repeat(40)}` };
    const fila = await (await fetch(`${B}?acao=fila`, { headers: auth })).json();
    assert.equal(fila.data.length, 1);
    assert.equal(fila.data[0].corpo, corpo, "corpo idêntico (a assinatura é conferida no ZapFlow)");
    assert.equal(fila.data[0].assinatura, sig);
    await fetch(`${B}?acao=confirmar`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ ids: [fila.data[0].id] }) });
    assert.equal((await (await fetch(`${B}?acao=fila`, { headers: auth })).json()).data.length, 0);
  } finally {
    php.kill();
  }
});
