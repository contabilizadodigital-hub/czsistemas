import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { abrirBanco } from "../src/lib/db.ts";
import { gerarFaturasDoMes, lancarDespesasDoMes, projetar, resumoDoMes } from "../src/lib/financeiro.ts";
import { assinar, processarWebhook, sincronizar } from "../src/lib/integracoes.ts";
import type { Sistema } from "../src/lib/financeiro.ts";
import { cobraNoMes, paraCentavos, vencimentoNoMes } from "../src/lib/util.ts";

const novo = () => abrirBanco(":memory:");
/** Banco de quem já usava a Central com o ZapFlow (até a 0.4.0): a linha dele continua lá, em outra área. */
const deAntes = () => { const db = novo(); db.exec(`INSERT INTO sistemas (id, slug, nome, area) VALUES (4, 'zapflow', 'ZapFlow', 'zapflow')`); return db; };
const portal = (db: ReturnType<typeof novo>) => db.prepare("SELECT * FROM sistemas WHERE slug='portal'").get() as unknown as Sistema;

test("util: valores e datas", () => {
  assert.equal(paraCentavos("1.234,56"), 123456);
  assert.equal(paraCentavos("189"), 18900);
  assert.equal(paraCentavos(19.9), 1990);
  assert.equal(vencimentoNoMes("2027-02", 31), "2027-02-28");
  const anual = { ciclo: "anual", inicio: "2026-03-01", fim: null, status: "ativa" };
  assert.ok(cobraNoMes(anual, "2027-03"));
  assert.ok(!cobraNoMes(anual, "2027-04"));
});

test("cria os sistemas padrão", () => {
  const db = novo();
  const s = db.prepare("SELECT slug, status FROM sistemas ORDER BY id").all();
  assert.deepEqual(s.map((x: any) => x.slug), ["portal", "contabil", "minhas-financas"]);
  assert.equal((s[1] as any).status, "homologacao");
});

test("gera faturas e despesas do mês sem duplicar", () => {
  const db = novo();
  const c = db.prepare("INSERT INTO clientes (nome) VALUES ('X')").run();
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, 1, 'P', 10000, '2026-01-01')").run(c.lastInsertRowid);
  db.prepare("INSERT INTO despesas_recorrentes (categoria, descricao, valor_centavos, inicio) VALUES ('Infra','VPS',3000,'2026-01-01')").run();
  assert.equal(gerarFaturasDoMes(db, "2026-11"), 1);
  assert.equal(gerarFaturasDoMes(db, "2026-11"), 0);
  assert.equal(lancarDespesasDoMes(db, "2026-11"), 1);
  assert.equal(lancarDespesasDoMes(db, "2026-11"), 0);
  const r = resumoDoMes(db, "2026-11");
  assert.equal(r.faturado, 10000);
  assert.equal(r.despesasTotal, 3000);
  assert.equal(r.mrr, 10000);
});

test("projeção aplica crescimento, churn, inadimplência e saldo", () => {
  const db = novo();
  const c = db.prepare("INSERT INTO clientes (nome) VALUES ('X')").run();
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, 1, 'P', 100000, '2026-01-01')").run(c.lastInsertRowid);
  db.prepare("INSERT INTO despesas_recorrentes (categoria, descricao, valor_centavos, inicio) VALUES ('Infra','VPS',40000,'2026-01-01')").run();
  const l = projetar(db, { inicio: "2026-12", meses: 3, saldoInicial: 0, crescimento: 0, churn: 0, inadimplencia: 10, reajusteDespesas: 0 });
  assert.equal(l[0].receitaLiquida, 90000);
  assert.equal(l[0].resultado, 50000);
  assert.equal(l[2].saldo, 150000);
  const g = projetar(db, { inicio: "2026-12", meses: 2, saldoInicial: 0, crescimento: 10, churn: 0, inadimplencia: 0, reajusteDespesas: 0 });
  assert.equal(g[1].receitaRecorrente, 110000);
});

test("webhook: valida HMAC e aplica eventos em sequência", () => {
  const db = novo();
  db.prepare("UPDATE sistemas SET webhook_secret='s3gredo' WHERE slug='portal'").run();
  const s = portal(db);
  const corpo = JSON.stringify({ eventos: [
    { evento: "cliente.upsert", dados: { id: "7", nome: "Cliente Sete", documento: "123.456.789-09" } },
    { evento: "assinatura.upsert", dados: { id: "A7", cliente_id: "7", plano: "Pro", valor: "349,00", inicio: "2026-10-01" } },
    { evento: "fatura.upsert", dados: { id: "F7", cliente_id: "7", assinatura_id: "A7", valor_centavos: 34900, vencimento: "2026-11-10" } },
    { evento: "fatura.paga", dados: { id: "F7", pago_em: "2026-11-09", forma_pagamento: "pix" } },
  ] });
  assert.equal(processarWebhook(db, s, corpo, "sha256=errada").status, 401);
  const r = processarWebhook(db, s, corpo, assinar("s3gredo", corpo));
  assert.equal(r.status, 200);
  const f = db.prepare("SELECT status, valor_centavos FROM faturas WHERE externo_id='F7'").get() as any;
  assert.deepEqual({ ...f }, { status: "paga", valor_centavos: 34900 });
  const cli = db.prepare("SELECT documento FROM clientes WHERE externo_id='7'").get() as any;
  assert.equal(cli.documento, "12345678909");
  // Reenvio é idempotente
  processarWebhook(db, s, corpo, assinar("s3gredo", corpo));
  assert.equal((db.prepare("SELECT COUNT(*) q FROM faturas").get() as any).q, 1);
});

test("webhook: vincula fatura do Portal à fatura já gerada pela Central", () => {
  const db = novo();
  db.prepare("UPDATE sistemas SET webhook_secret='x' WHERE slug='portal'").run();
  const s = portal(db);
  const ev = (eventos: unknown[]) => { const b = JSON.stringify({ eventos }); return processarWebhook(db, s, b, assinar("x", b)); };
  ev([{ evento: "cliente.upsert", dados: { id: "1", nome: "A" } },
      { evento: "assinatura.upsert", dados: { id: "S1", cliente_id: "1", plano: "P", valor: 100, inicio: "2026-01-01" } }]);
  gerarFaturasDoMes(db, "2026-11");
  ev([{ evento: "fatura.upsert", dados: { id: "F1", cliente_id: "1", assinatura_id: "S1", competencia: "2026-11", valor: 100, vencimento: "2026-11-10", status: "paga" } }]);
  const fs = db.prepare("SELECT externo_id, status FROM faturas").all() as any[];
  assert.equal(fs.length, 1);
  assert.equal(fs[0].externo_id, "F1");
  assert.equal(fs[0].status, "paga");
});

test("sincronização PULL com API fake", async () => {
  const db = novo();
  db.prepare("UPDATE sistemas SET api_url='http://portal/api', api_token='t' WHERE slug='portal'").run();
  const dados: Record<string, unknown[]> = {
    clientes: [{ id: "101", nome: "Loja", documento: "11222333000181" }],
    assinaturas: [{ id: "A1", cliente_id: "101", plano: "Essencial", valor: "189,00", inicio: "2026-01-01" },
                  { id: "A2", cliente_id: "999", plano: "Órfã", valor: 1, inicio: "2026-01-01" }],
    faturas: [],
  };
  const fakeFetch = async (url: string, init: RequestInit) => {
    assert.equal((init.headers as Record<string, string>).Authorization, "Bearer t");
    const k = url.split("/central/")[1];
    if (!(k in dados)) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify({ data: dados[k] }), { status: 200 });
  };
  const r = await sincronizar(db, portal(db), fakeFetch);
  assert.equal(r.contagem.clientes.ok, 1);
  assert.equal(r.contagem.assinaturas.ok, 1);
  assert.equal(r.contagem.assinaturas.erro, 1);
  assert.equal((db.prepare("SELECT valor_centavos v FROM assinaturas").get() as any).v, 18900);
});

test("despesas vindas de um sistema: sync e webhook", async () => {
  const db = deAntes();
  db.prepare("UPDATE sistemas SET api_url='http://z/api', webhook_secret='k' WHERE slug='zapflow'").run();
  const z = db.prepare("SELECT * FROM sistemas WHERE slug='zapflow'").get() as unknown as Sistema;
  const dados: Record<string, unknown[]> = {
    clientes: [], assinaturas: [], faturas: [],
    despesas: [{ id: "E1", descricao: "Aluguel", categoria: "Fixas", valor_centavos: 250000, vencimento: "2026-12-05", status: "a_pagar" }],
  };
  const f = async (url: string) => new Response(JSON.stringify({ data: dados[url.split("/central/")[1]] }));
  await sincronizar(db, z, f);
  await sincronizar(db, z, f);
  assert.equal((db.prepare("SELECT COUNT(*) q FROM despesas").get() as any).q, 1);
  const corpo = JSON.stringify({ evento: "despesa.paga", dados: { id: "E1", pago_em: "2026-12-04" } });
  assert.equal(processarWebhook(db, z, corpo, assinar("k", corpo)).status, 200);
  assert.equal((db.prepare("SELECT status FROM despesas WHERE externo_id='E1'").get() as any).status, "paga");
});

test("migra banco antigo sem colunas novas", () => {
  const caminho = `${process.env.TMPDIR ?? "/tmp"}/central-migra-${process.pid}.db`;
  const { DatabaseSync } = require("node:sqlite");
  const velho = new DatabaseSync(caminho);
  velho.exec("CREATE TABLE sistemas (id INTEGER PRIMARY KEY, slug TEXT UNIQUE, nome TEXT, status TEXT DEFAULT 'producao', descricao TEXT, cor TEXT DEFAULT '#000', api_url TEXT, api_token TEXT, webhook_secret TEXT, ultima_sync TEXT);");
  velho.exec("CREATE TABLE despesas (id INTEGER PRIMARY KEY, sistema_id INTEGER, recorrente_id INTEGER, categoria TEXT, descricao TEXT, fornecedor TEXT, competencia TEXT, valor_centavos INTEGER, vencimento TEXT, status TEXT DEFAULT 'a_pagar', pago_em TEXT, criado_em TEXT, UNIQUE (recorrente_id, competencia));");
  velho.close();
  const db = abrirBanco(caminho);
  const cols = (db.prepare("PRAGMA table_info(despesas)").all() as any[]).map((c) => c.name);
  assert.ok(cols.includes("externo_id"));
  db.close();
  require("node:fs").rmSync(caminho, { force: true });
});

test("duas cobranças da mesma assinatura no mesmo mês não quebram a importação", () => {
  const db = deAntes();
  db.prepare("UPDATE sistemas SET webhook_secret='x' WHERE slug='zapflow'").run();
  const z = db.prepare("SELECT * FROM sistemas WHERE slug='zapflow'").get() as unknown as Sistema;
  const b = JSON.stringify({ eventos: [
    { evento: "cliente.upsert", dados: { id: "c", nome: "C" } },
    { evento: "assinatura.upsert", dados: { id: "s", cliente_id: "c", plano: "P", valor: 10, inicio: "2026-10-01" } },
    { evento: "fatura.upsert", dados: { id: "f1", cliente_id: "c", assinatura_id: "s", valor: 10, vencimento: "2026-10-10" } },
    { evento: "fatura.upsert", dados: { id: "f2", cliente_id: "c", assinatura_id: "s", valor: 5, vencimento: "2026-10-20" } },
  ] });
  const r = processarWebhook(db, z, b, assinar("x", b)) as any;
  assert.ok(r.resultados.every((x: any) => x.ok));
  assert.equal((db.prepare("SELECT assinatura_id FROM faturas WHERE externo_id='f2'").get() as any).assinatura_id, null);
});

test("login unificado: passe assinado, curto e único", async () => {
  const { gerarPasse, destinoSeguro } = await import("../src/lib/sso.ts");
  const crypto = await import("node:crypto");
  const t1 = gerarPasse("zapflow", "entrar", { nome: "A", email: "a@x.com", papel: "admin" }, "s");
  const t2 = gerarPasse("zapflow", "entrar", { nome: "A", email: "a@x.com", papel: "admin" }, "s");
  const [corpo, sig] = t1.split(".");
  assert.equal(sig, crypto.createHmac("sha256", "s").update(corpo).digest("base64url"));
  const d = JSON.parse(Buffer.from(corpo, "base64url").toString());
  assert.equal(d.aud, "zapflow");
  assert.ok(d.exp - Date.now() / 1000 <= 60);
  assert.notEqual(t1, t2);
  assert.equal(destinoSeguro("//evil.com"), "/");
  assert.equal(destinoSeguro("/clientes"), "/clientes");
});

test("usuários: senha, papéis, sistemas e último admin", async () => {
  const U = await import("../src/lib/usuarios.ts");
  const db = novo();
  assert.equal(U.contarUsuarios(db), 0);
  const h = U.hashSenha("segredo123");
  assert.ok(U.conferirSenha("segredo123", h));
  assert.ok(!U.conferirSenha("errada123", h));
  assert.ok(U.validarSenha("curta1"));
  assert.ok(U.validarSenha("semnumeros"));
  assert.equal(U.validarSenha("boa-senha-1"), null);
  assert.equal(U.validarSenha(U.senhaTemporaria()), null);

  const admin = U.criarUsuario(db, { nome: "Ana", email: "ANA@x.com", senha: "abcdef12", papel: "admin" });
  assert.throws(() => U.criarUsuario(db, { nome: "Dup", email: "ana@x.com", senha: "abcdef12", papel: "leitura" }), /Já existe/);
  const at = U.criarUsuario(db, { nome: "Bia", email: "bia@x.com", senha: "abcdef12", papel: "atendimento", sistemas: ["zapflow"] });
  const bia = U.buscarPorId(db, at)!;
  assert.ok(U.podeAbrir(bia, "zapflow"));
  assert.ok(!U.podeAbrir(bia, "portal"));
  assert.ok(!U.pode(bia, "financeiro.ver"));
  assert.ok(U.pode(bia, "cadastros.ver"));
  assert.ok(U.podeAbrir(U.buscarPorId(db, admin)!, "portal"));
  assert.ok(U.pode({ papel: "leitura" }, "financeiro.ver"));
  assert.ok(!U.pode({ papel: "leitura" }, "financeiro.editar"));
  assert.throws(() => U.garantirOutroAdmin(db, admin), /administrador/);

  for (let i = 0; i < 8; i++) U.registrarFalha("ip|x");
  assert.ok(U.bloqueado("ip|x") > 0);
  U.limparFalhas("ip|x");
  assert.equal(U.bloqueado("ip|x"), 0);
  // IP trocado a cada tentativa: o limite por conta continua valendo e o mapa não cresce sem fim
  for (let i = 0; i < 6000; i++) { U.registrarFalha(`ip${i}|y`); U.registrarFalha("conta|y"); }
  assert.ok(U.bloqueado("conta|y", 24) > 0);
  assert.equal(U.bloqueado("ip5999|y", 5), 0);
});

test("ADMIN_PASSWORD cria o 1º administrador (compatibilidade)", async () => {
  const U = await import("../src/lib/usuarios.ts");
  process.env.ADMIN_PASSWORD = "senha-antiga-1";
  process.env.CENTRAL_ADMIN_EMAIL = "dono@escritorio.com";
  try {
    const db = novo();
    const u = U.buscarPorEmail(db, "dono@escritorio.com")!;
    assert.equal(u.papel, "admin");
    assert.ok(U.conferirSenha("senha-antiga-1", u.senha_hash));
  } finally {
    delete process.env.ADMIN_PASSWORD;
    delete process.env.CENTRAL_ADMIN_EMAIL;
  }
});

test("sincroniza site PHP com {recurso} na URL e despesas opcionais", async () => {
  const db = novo();
  db.prepare("UPDATE sistemas SET api_url='https://site/api/central.php?sistema=portal&recurso={recurso}', api_token='t' WHERE slug='portal'").run();
  const urls: string[] = [];
  const f = async (url: string) => {
    urls.push(url);
    const r = new URL(url).searchParams.get("recurso")!;
    const dados: Record<string, unknown[]> = {
      clientes: [{ id: "1", nome: "Padaria", documento: "11.222.333/0001-81" }],
      assinaturas: [{ id: "h1", cliente_id: "1", plano: "Honorários contábeis", valor_centavos: 45000, inicio: "2026-10-01" }],
      faturas: [{ id: "m1", cliente_id: "1", assinatura_id: "h1", competencia: "2026-11", valor_centavos: 45000, vencimento: "2026-11-10", status: "paga", pago_em: "2026-11-08" }],
      despesas: [{ id: "d1", descricao: "Hospedagem", valor_centavos: 8990, vencimento: "2026-11-01", status: "paga" }],
    };
    return new Response(JSON.stringify({ data: dados[r] }));
  };
  const r = await sincronizar(db, portal(db), f);
  assert.ok(urls[0].endsWith("recurso=clientes"));
  assert.equal(r.erros.length, 0);
  assert.equal(gerarFaturasDoMes(db, "2026-11"), 0); // a mensalidade do site já cobre a assinatura no mês
  const { urlSso } = await import("../src/lib/sso.ts");
  assert.equal(urlSso({ app_url: "https://s/admin", sso_endpoint: "https://s/api/central.php?acao={acao}" }, "sso-logout"), "https://s/api/central.php?acao=sso-logout");
  assert.equal(urlSso({ app_url: "http://z:4180" }, "sso"), "http://z:4180/api/auth/sso");
});

test("escritório e ZapFlow não se misturam", async () => {
  const F = await import("../src/lib/financeiro.ts");
  const db = deAntes();
  const id = (slug: string) => (db.prepare("SELECT id FROM sistemas WHERE slug = ?").get(slug) as any).id;
  const c1 = db.prepare("INSERT INTO clientes (nome, sistema_origem_id) VALUES ('Padaria', ?)").run(id("portal")).lastInsertRowid;
  const c2 = db.prepare("INSERT INTO clientes (nome, sistema_origem_id) VALUES ('Lead WhatsApp', ?)").run(id("zapflow")).lastInsertRowid;
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, ?, 'Honorários', 50000, '2026-01-01')").run(c1, id("portal"));
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, ?, 'Contrato', 90000, '2026-01-01')").run(c2, id("zapflow"));
  db.prepare("INSERT INTO despesas (sistema_id, categoria, descricao, competencia, valor_centavos, vencimento) VALUES (NULL, 'Geral', 'Aluguel', '2026-11', 100000, '2026-11-05')").run();
  db.prepare("INSERT INTO despesas (sistema_id, categoria, descricao, competencia, valor_centavos, vencimento) VALUES (?, 'Zap', 'Anúncio', '2026-11', 7000, '2026-11-05')").run(id("zapflow"));
  assert.equal(F.gerarFaturasDoMes(db, "2026-11"), 1); // só a do escritório
  const esc = F.resumoDoMes(db, "2026-11");
  assert.equal(esc.faturado, 50000);
  assert.equal(esc.despesasTotal, 100000);
  assert.equal(esc.mrr, 50000);
  assert.equal(esc.clientesAtivos, 1);
  assert.ok(!esc.sistemas.some((s: any) => s.slug === "zapflow"));
  const zap = F.resumoDoMes(db, "2026-11", "zapflow");
  assert.equal(zap.mrr, 90000);
  assert.equal(zap.despesasTotal, 7000);
  const p = F.projetar(db, { inicio: "2026-12", meses: 1, saldoInicial: 0, crescimento: 0, churn: 0, inadimplencia: 0, reajusteDespesas: 0 });
  assert.equal(p[0].receitaRecorrente, 50000);
});

test("configurações: padrão, gravação e limites", async () => {
  const C = await import("../src/lib/config.ts");
  const db = novo();
  assert.equal(C.lerConfig(db, "dia_vencimento_padrao"), 10);
  C.gravarConfig(db, "categorias_despesa", ["Aluguel", "Folha"]);
  assert.deepEqual(C.lerConfig(db, "categorias_despesa"), ["Aluguel", "Folha", "Retirada/pró-labore"]); // a categoria da retirada sempre aparece
  assert.equal(C.todasConfig(db).escritorio_nome, "Central do Escritório");
  assert.equal(C.limitar("500", 1, 72, 12), 72);
  assert.equal(C.limitar("abc", 1, 72, 12), 12);
  assert.equal(C.chaveApiPortal(db), process.env.CENTRAL_API_KEY ?? null);
  C.gravarConfig(db, "api_key_portal", C.novaChaveApi());
  assert.match(C.chaveApiPortal(db)!, /^czc_/);
});

test("análises: equilíbrio, atrasos, concentração, regime e reajuste", async () => {
  const A = await import("../src/lib/analise.ts");
  const { hoje, somarMeses, mesAtual } = await import("../src/lib/util.ts");
  const db = novo();
  const portal = (db.prepare("SELECT id FROM sistemas WHERE slug='portal'").get() as any).id;
  const cli = (nome: string, regime: string, horas: number | null) =>
    Number(db.prepare("INSERT INTO clientes (nome, sistema_origem_id, regime, horas_mes) VALUES (?, ?, ?, ?)").run(nome, portal, regime, horas).lastInsertRowid);
  const grande = cli("Grande", "lp", 10), pequeno = cli("Pequeno", "mei", 4);
  const comp = mesAtual();
  const a1 = Number(db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, ?, 'H', 300000, ?)").run(grande, portal, somarMeses(comp, -14) + "-01").lastInsertRowid);
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, ?, 'H', 30000, ?)").run(pequeno, portal, comp + "-01");
  // histórico do Grande: 14 meses no mesmo valor -> reajuste atrasado
  for (let i = -14; i <= 0; i++) db.prepare("INSERT INTO faturas (cliente_id, sistema_id, assinatura_id, descricao, competencia, valor_centavos, vencimento, status, pago_em) VALUES (?, ?, ?, 'H', ?, 300000, ?, 'paga', ?)")
    .run(grande, portal, a1, somarMeses(comp, i), somarMeses(comp, i) + "-05", somarMeses(comp, i) + "-05");
  // atraso de 40 dias do Pequeno
  const venc = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
  db.prepare("INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento) VALUES (?, ?, 'avulsa', ?, 30000, ?)").run(pequeno, portal, venc.slice(0, 7), venc);
  db.prepare("INSERT INTO despesas (categoria, descricao, competencia, valor_centavos, vencimento) VALUES ('Fixas', 'Aluguel', ?, 200000, ?)").run(comp, comp + "-01");

  const e = A.equilibrio(db, comp);
  assert.equal(e.custos, 200000);
  assert.equal(e.falta, 0);
  assert.equal(e.diaCoberto, comp + "-05");
  const at = A.inadimplenciaPorIdade(db);
  assert.equal(at.faixas.find((f) => f.id === "31-60")!.valor, 30000);
  const c = A.concentracao(db);
  assert.ok(c.alerta && c.alerta.includes("Grande"));
  const reg = A.carteiraPorRegime(db);
  assert.equal(reg[0].nome, "Lucro Presumido");
  const m = A.movimento(db, comp);
  assert.equal(m.novos.length, 1);
  const r = A.rentabilidade(db, { valorHoraMeta: 100, indicePct: 5 });
  const g = r.linhas.find((l) => l.nome === "Grande")!;
  assert.equal(g.porHora, 30000);          // R$ 3.000 / 10 h = R$ 300/h
  assert.ok(g.reajustar && g.semReajuste!.meses >= 12);
  assert.equal(g.sugerido, 315000);
  const p = r.linhas.find((l) => l.nome === "Pequeno")!;
  assert.equal(p.abaixoDaMeta, true);       // R$ 300 / 4 h = R$ 75/h < meta R$ 100/h
  void hoje;
});

import { crc16, linkWhatsApp, listaParaCobrar, montarMensagem, pixCopiaECola, registrarContato, telefoneWhatsApp } from "../src/lib/cobranca.ts";
import { MODELOS_PADRAO } from "../src/lib/config.ts";

test("cobrança: Pix copia e cola no padrão do Banco Central", () => {
  assert.equal(crc16("123456789"), "29B1");
  // exemplo do manual do BR Code (sem valor)
  assert.equal(
    pixCopiaECola({ chave: "123e4567-e12b-12d1-a456-426655440000", nome: "Fulano de Tal", cidade: "BRASILIA" }),
    "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D",
  );
  const comValor = pixCopiaECola({ chave: "12.345.678/0001-95", nome: "Escritório Ação", cidade: "São Paulo", valorCentavos: 18990, txid: "FAT-12" });
  assert.match(comValor, /540[0-9]189\.90/);
  assert.match(comValor, /5915Escritorio Acao6009Sao Paulo/);
  assert.match(comValor, /0505FAT12/);
  assert.equal(comValor.slice(-4), crc16(comValor.slice(0, -4)));
  assert.throws(() => pixCopiaECola({ chave: " ", nome: "x", cidade: "y" }));
});

test("cobrança: telefone e link do WhatsApp", () => {
  assert.equal(telefoneWhatsApp("(11) 98765-4321"), "5511987654321");
  assert.equal(telefoneWhatsApp("+55 11 3333-4444"), "551133334444");
  assert.equal(telefoneWhatsApp("123"), null);
  assert.equal(telefoneWhatsApp(null), null);
  assert.equal(linkWhatsApp("11987654321", "Olá & tchau"), "https://wa.me/5511987654321?text=Ol%C3%A1%20%26%20tchau");
});

test("cobrança: lista o que cobrar, monta a mensagem e registra o contato só quando pedido", () => {
  const db = deAntes();
  const c = db.prepare("INSERT INTO clientes (nome, documento, telefone) VALUES ('Maria Souza', '12345678909', '11987654321')").run().lastInsertRowid;
  const ins = db.prepare("INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento, status) VALUES (?, ?, ?, '2026-12', ?, ?, ?)");
  ins.run(c, 1, "Honorários dez", 30000, "2026-12-01", "pendente");   // atrasada
  ins.run(c, 1, "Avulsa", 5000, "2026-12-10", "pendente");            // vence hoje
  ins.run(c, 1, "Futura", 7000, "2026-12-12", "pendente");            // em 2 dias
  ins.run(c, 1, "Longe", 7000, "2026-12-30", "pendente");             // fora da janela
  ins.run(c, 1, "Paga", 7000, "2026-12-01", "paga");                  // já paga
  ins.run(c, 4, "ZapFlow", 7000, "2026-12-01", "pendente");           // outra área (ZapFlow)

  const l = listaParaCobrar(db, "2026-12-10", 3);
  assert.deepEqual(l.map((i) => [i.descricao, i.situacao, i.dias]), [
    ["Honorários dez", "atraso", 9], ["Avulsa", "hoje", 0], ["Futura", "lembrete", -2],
  ]);
  assert.ok(l.every((i) => i.contatos === 0));

  const msg = montarMensagem(MODELOS_PADRAO.atraso, l[0], "PIXCODE");
  assert.match(msg, /^Olá, Maria!/);
  assert.match(msg, /R\$\s?300,00/);
  assert.match(msg, /01\/12\/2026 \(9 dias de atraso\)/);
  assert.match(msg, /Pix copia e cola:\nPIXCODE/);
  assert.doesNotMatch(montarMensagem(MODELOS_PADRAO.atraso, l[0], null), /Pix/);
  assert.match(montarMensagem("Olá, {nome}!", { ...l[0], cliente: "Padaria Pão Dourado Ltda", documento: "12345678000195" }, null), /Olá, Padaria Pão Dourado Ltda!/);

  registrarContato(db, l[0].id, { id: 1, nome: "Ana" }, "whatsapp", "prometeu sexta");
  const depois = listaParaCobrar(db, "2026-12-10", 3);
  assert.equal(depois[0].contatos, 1);
  assert.equal(depois[0].ultimo_por, "Ana");
  // registrar contato não muda o status da fatura
  assert.equal((db.prepare("SELECT status FROM faturas WHERE id = ?").get(l[0].id) as any).status, "pendente");
});

import {
  competenciaComPrazoEm, definirObrigacoesDoCliente, gerarTarefasDoMes, mudarStatus, prazoDe, sugeridosPara, tarefasDoMes, tipos,
} from "../src/lib/obrigacoes.ts";

test("obrigações: competência e prazo por periodicidade", () => {
  const mensal = { periodicidade: "mensal" as const, deslocamento: 1, dia_prazo: 20, mes_prazo: null };
  assert.equal(competenciaComPrazoEm(mensal, "2026-12"), "2026-11");
  assert.equal(prazoDe(mensal, "2026-11"), "2026-12-20");
  assert.equal(prazoDe({ ...mensal, dia_prazo: 31 }, "2027-01"), "2027-02-28");
  const tri = { periodicidade: "trimestral" as const, deslocamento: 1, dia_prazo: 31, mes_prazo: null };
  assert.equal(competenciaComPrazoEm(tri, "2026-10"), "2026-T3");
  assert.equal(competenciaComPrazoEm(tri, "2026-11"), null);
  assert.equal(prazoDe(tri, "2026-T3"), "2026-10-31");
  assert.equal(prazoDe(tri, "2026-T4"), "2027-01-31");
  const anual = { periodicidade: "anual" as const, deslocamento: 0, dia_prazo: 31, mes_prazo: 5 };
  assert.equal(competenciaComPrazoEm(anual, "2027-05"), "2026");
  assert.equal(competenciaComPrazoEm(anual, "2027-04"), null);
  assert.equal(prazoDe(anual, "2026"), "2027-05-31");
});

test("obrigações: catálogo, sugestão por regime e geração manual sem duplicar", () => {
  const db = novo();
  assert.ok(tipos(db).length >= 10);
  const sn = sugeridosPara(db, "sn");
  const siglas = (ids: number[]) => tipos(db).filter((t) => ids.includes(t.id)).map((t) => t.sigla);
  assert.ok(siglas(sn).includes("PGDAS-D") && !siglas(sn).includes("DAS-MEI"));
  assert.deepEqual(sugeridosPara(db, null), []);

  const c = Number(db.prepare("INSERT INTO clientes (nome, regime) VALUES ('Padaria', 'sn')").run().lastInsertRowid);
  const inativo = Number(db.prepare("INSERT INTO clientes (nome, ativo) VALUES ('Antigo', 0)").run().lastInsertRowid);
  // nada é criado antes de cadastrar e clicar
  assert.equal(gerarTarefasDoMes(db, "2027-03"), 0);
  definirObrigacoesDoCliente(db, c, sn);
  definirObrigacoesDoCliente(db, inativo, sn);
  const n = gerarTarefasDoMes(db, "2027-03");
  const t = tarefasDoMes(db, "2027-03", "2027-03-21");
  assert.equal(t.length, n);
  assert.ok(t.every((x) => x.cliente === "Padaria"));
  const defis = t.find((x) => x.sigla === "DEFIS")!;
  assert.equal(defis.competencia, "2026");
  assert.equal(defis.prazo, "2027-03-31");
  const pgdas = t.find((x) => x.sigla === "PGDAS-D")!;
  assert.equal(pgdas.competencia, "2027-02");
  assert.ok(pgdas.atrasada);
  assert.equal(gerarTarefasDoMes(db, "2027-03"), 0);

  mudarStatus(db, pgdas.id, "concluida", "Ana");
  const depois = tarefasDoMes(db, "2027-03", "2027-03-21").find((x) => x.id === pgdas.id)!;
  assert.equal(depois.status, "concluida");
  assert.equal(depois.concluida_por, "Ana");
  assert.ok(!depois.atrasada);
  // gerar de novo não reabre o que foi concluído
  gerarTarefasDoMes(db, "2027-03");
  assert.equal(tarefasDoMes(db, "2027-03", "2027-03-21").find((x) => x.id === pgdas.id)!.status, "concluida");
});

import { chaveTelefone } from "../src/lib/whatsapp/contatos.ts";
import { buscarFechados, cadastrarFechado, ignorarFechado } from "../src/lib/fechados.ts";

test("fechados: só quem está em Fechado e ainda não é cliente; cadastra só no clique e não repete", () => {
  const db = novo();
  const existente = Number(db.prepare("INSERT INTO clientes (nome, documento, telefone) VALUES ('Padaria Antiga', '12345678000195', '(11) 97777-0000')").run().lastInsertRowid);
  const ct = (nome: string, tel: string, etapa: string, doc: string | null = null, valor = 0) => Number(db.prepare(`INSERT INTO wa_contatos (chave, telefone, nome, tipo, etapa, documento, valor_centavos, criado_em, fechado_em)
    VALUES (?, ?, ?, 'novo', ?, ?, ?, '2026-12-01T10:00:00.000Z', '2026-12-10T10:00:00.000Z')`).run(chaveTelefone(tel), tel, nome, etapa, doc, valor).lastInsertRowid);
  const oficina = ct("Oficina Nova", "5511999990000", "fechado", "98765432000198", 45000);
  ct("Padaria (mesmo CNPJ)", "5511988880000", "fechado", "12345678000195", 30000);
  ct("Padaria (mesmo telefone)", "551177770000", "fechado");                         // sem o 9: é o mesmo telefone
  const desistiu = ct("Desistiu", "5511966660000", "fechado"), outro = ct("Outro", "5511944440000", "fechado");
  ct("Ainda conversando", "5511955550000", "conversa");
  const r = buscarFechados(db);
  assert.deepEqual(r.leads.map((l) => l.nome).sort(), ["Desistiu", "Oficina Nova", "Outro"]);
  assert.deepEqual([r.leads.find((l) => l.contato === oficina)!.documento, r.ocultos], ["98765432000198", 0]);
  // nada foi cadastrado só por listar
  assert.equal((db.prepare("SELECT COUNT(*) n FROM assinaturas").get() as any).n, 0);

  const base = { email: null, telefone: null, sistemaId: 2, plano: "Honorários", ciclo: "mensal" as const, diaVencimento: 10, inicio: "2026-12-01", usuario: "Ana" };
  const a = cadastrarFechado(db, { ...base, contatoId: `wa:${oficina}`, nome: "Oficina Nova", documento: "98765432000198", regime: "sn", valorCentavos: 45000, marcarObrigacoes: true });
  assert.ok(a.novoCliente);
  const conversa = db.prepare("SELECT tipo, cliente_id FROM wa_contatos WHERE id = ?").get(oficina) as any;
  assert.deepEqual([conversa.tipo, conversa.cliente_id], ["cliente", a.clienteId]);
  // digitou na hora o CNPJ de quem já é cliente: usa o cadastro que existe
  const b = cadastrarFechado(db, { ...base, contatoId: `wa:${outro}`, nome: "Padaria", documento: "12.345.678/0001-95", regime: null, valorCentavos: 30000, marcarObrigacoes: false });
  assert.deepEqual([b.clienteId, b.novoCliente], [existente, false]);
  assert.throws(() => cadastrarFechado(db, { ...base, contatoId: `wa:${oficina}`, nome: "x", documento: null, regime: null, valorCentavos: 100, marcarObrigacoes: false }), /já foi/);
  assert.throws(() => cadastrarFechado(db, { ...base, contatoId: "wa:999", nome: "x", documento: null, regime: null, valorCentavos: 100, sistemaId: 4, marcarObrigacoes: false }), /sistema do escritório/);
  ignorarFechado(db, `wa:${desistiu}`, "Ana");

  const ass = db.prepare("SELECT cliente_id, valor_centavos, sistema_id FROM assinaturas ORDER BY id").all() as any[];
  assert.deepEqual(ass.map((x) => [x.cliente_id, x.valor_centavos, x.sistema_id]), [[a.clienteId, 45000, 2], [existente, 30000, 2]]);
  assert.ok((db.prepare("SELECT COUNT(*) n FROM obrigacoes_cliente WHERE cliente_id = ?").get(a.clienteId) as any).n > 0);
  // a assinatura entra no faturamento do mês
  assert.equal(gerarFaturasDoMes(db, "2026-12"), 2);
  assert.deepEqual(buscarFechados(db), { leads: [], ocultos: 1 });
});

import { buscarOrigens, leituras, montarRelatorio } from "../src/lib/origem.ts";

test("origem dos clientes: agrupa por canal e soma a receita das assinaturas", () => {
  const db = novo();
  let n = 0;
  const lead = (canal: string, etapa: string, x: { campanha?: string; fechado?: string; valor?: number; cliente?: number } = {}) =>
    db.prepare(`INSERT INTO wa_contatos (chave, telefone, tipo, etapa, origem_canal, origem_campanha, criado_em, fechado_em, valor_centavos, cliente_id) VALUES (?, ?, ?, ?, ?, ?, '2026-10-01T09:00:00.000Z', ?, ?, ?)`)
      .run(`k${++n}`, `55119000000${n}`, x.cliente ? "cliente" : "novo", etapa, canal, x.campanha ?? null, x.fechado ?? null, x.valor ?? 0, x.cliente ?? null);
  // virou cliente aqui com assinatura anual de 6.000 (500/mês)
  const c = Number(db.prepare("INSERT INTO clientes (nome) VALUES ('Cliente Google')").run().lastInsertRowid);
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, inicio) VALUES (?, 2, 'P', 600000, 'anual', '2026-10-15')").run(c);
  lead("google_ads", "fechado", { campanha: "contador-sp", fechado: "2026-10-11T09:00:00.000Z", cliente: c });
  lead("google_ads", "proposta", { campanha: "contador-sp" });
  lead("google_ads", "perdido");
  lead("referral", "fechado", { valor: 50000, fechado: "2026-10-05T09:00:00.000Z" });
  lead("meta_ads", "novo"); lead("direct", "novo");
  assert.equal(buscarOrigens(db, "2026-11-01").length, 0);

  const r = montarRelatorio(db, buscarOrigens(db, "2026-06-04"));
  const g = r.canais.find((x) => x.canal === "google_ads")!;
  assert.deepEqual([g.leads, g.avancaram, g.fechados, g.perdidos, g.cadastrados, g.receitaMensal, g.diasAteFechar], [3, 2, 1, 1, 1, 50000, 10]);
  const i = r.canais.find((x) => x.canal === "referral")!;
  assert.deepEqual([i.fechados, i.receitaMensal, i.receitaEstimada], [1, 0, 50000]);
  assert.equal(r.canais[0].canal, "google_ads");
  assert.equal(r.total.leads, 6);
  assert.equal(r.campanhas[0].campanha, "contador-sp");
  const l = leituras(r).join(" | ");
  assert.match(l, /Google Ads é o canal que mais trouxe receita/);
  assert.match(l, /1 lead fechado ainda sem assinatura/);
});

import { conversasDoCliente, linhaDoTempo, obrigacoesDoCliente, resumoFinanceiro } from "../src/lib/ficha.ts";

test("ficha do cliente: financeiro, obrigações, linha do tempo e conversas do WhatsApp", () => {
  const db = novo();
  const c = Number(db.prepare("INSERT INTO clientes (nome, documento, telefone, criado_em) VALUES ('Padaria', '12345678000195', '(11) 98765-4321', '2026-01-02 10:00:00')").run().lastInsertRowid);
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, inicio) VALUES (?, 2, 'Simples', 45000, 'mensal', '2026-01-05')").run(c);
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, inicio) VALUES (?, 2, 'IRPF', 120000, 'anual', '2026-03-01')").run(c);
  const fat = db.prepare("INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento, status, pago_em, forma_pagamento) VALUES (?, 2, ?, ?, ?, ?, ?, ?, ?)");
  fat.run(c, "Honorários out", "2026-10", 45000, "2026-10-10", "paga", "2026-10-09", "pix");
  fat.run(c, "Honorários nov", "2026-11", 45000, "2026-11-10", "paga", "2026-11-15", "pix");
  const atrasada = Number(fat.run(c, "Honorários dez", "2026-12", 45000, "2026-12-01", "pendente", null, null).lastInsertRowid);
  registrarContato(db, atrasada, { id: 1, nome: "Ana" }, "whatsapp", "vai pagar sexta");

  const r = resumoFinanceiro(db, c, "2026-12-10");
  assert.equal(r.mensal, 45000 + 10000);
  assert.deepEqual([r.atraso, r.faturasAtrasadas, r.atrasoDesde], [45000, 1, "2026-12-01"]);
  assert.deepEqual([r.pago12m, r.pagas12m, r.pontualidade], [90000, 2, 50]);
  assert.equal(r.clienteDesde, "2026-01-05");

  definirObrigacoesDoCliente(db, c, sugeridosPara(db, "sn"));
  gerarTarefasDoMes(db, "2026-12");
  const o = obrigacoesDoCliente(db, c);
  assert.ok(o.tipos.includes("PGDAS-D"));
  assert.ok(o.abertas.length > 0);
  mudarStatus(db, o.abertas[0].id, "concluida", "Bia");

  const t = linhaDoTempo(db, c);
  const textos = t.map((e) => e.texto).join(" | ");
  assert.match(textos, /Pagou Honorários nov: R\$\s?450,00 via pix \(após o vencimento\)/);
  assert.match(textos, /Cobrança de Honorários dez por whatsapp \(Ana\): vai pagar sexta/);
  assert.match(textos, /concluída por Bia/);
  assert.match(textos, /Início da assinatura Simples/);
  assert.ok(t.every((e, i) => i === 0 || t[i - 1].quando >= e.quando));

  // conversas: a ligada ao cliente, a de mesmo CPF/CNPJ e a de mesmo telefone; a de outra pessoa não
  const cli = { id: c, documento: "12345678000195", telefone: "(11) 98765-4321" };
  assert.deepEqual(conversasDoCliente(db, cli), []);
  const ins = db.prepare("INSERT INTO wa_contatos (chave, telefone, documento, cliente_id, tipo) VALUES (?, ?, ?, ?, ?)");
  const ids = [ins.run("a", "5521900000001", null, c, "cliente"), ins.run("b", "5521900000002", "12345678000195", null, "desconhecido"), ins.run(chaveTelefone("551187654321")!, "551187654321", null, null, "desconhecido")].map((r) => Number(r.lastInsertRowid));
  ins.run("d", "5521900000004", null, null, "desconhecido");
  assert.deepEqual(conversasDoCliente(db, cli).map((x) => x.id).sort(), ids);
});

import { candidatos, conciliar, confianca, desfazer, ignorar, importarExtrato, lancamentos, lerCSV, lerOFX } from "../src/lib/conciliacao.ts";

const OFX = `OFXHEADER:100
DATA:OFXSGML
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>0260<ACCTID>12345-6</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261205120000[-3:BRT]<TRNAMT>450.00<FITID>A1<MEMO>PIX RECEBIDO PADARIA PAO BOM LTDA 12345678000195
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261206<TRNAMT>-89.90<FITID>A2<NAME>CONTA LUZ<MEMO>DEBITO AUTOMATICO ENEL
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261206<TRNAMT>-12,50<FITID>A3<MEMO>TARIFA PACOTE
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

test("conciliação: lê OFX e CSV de banco", () => {
  const o = lerOFX(OFX);
  assert.equal(o.conta, "12345-6");
  assert.deepEqual(o.linhas.map((l) => [l.data, l.valor_centavos, l.id]), [["2026-12-05", 45000, "A1"], ["2026-12-06", -8990, "A2"], ["2026-12-06", -1250, "A3"]]);
  assert.equal(o.linhas[1].descricao, "CONTA LUZ · DEBITO AUTOMATICO ENEL");

  const csv = lerCSV(`Extrato conta corrente\nData;Histórico;Valor;Saldo\n01/12/2026;Saldo anterior;;1.000,00\n02/12/2026;"PIX RECEBIDO; MARIA";1.234,56;2.234,56\n03/12/2026;PAGTO BOLETO;-300,00;1.934,56\n`);
  assert.deepEqual(csv.map((l) => [l.data, l.valor_centavos, l.descricao]), [["2026-12-02", 123456, "PIX RECEBIDO; MARIA"], ["2026-12-03", -30000, "PAGTO BOLETO"]]);
  const cd = lerCSV(`Data,Descrição,Crédito,Débito\n2026-12-02,TED JOAO,"500,00",\n2026-12-03,ALUGUEL,,"1.500,00"\n`);
  assert.deepEqual(cd.map((l) => l.valor_centavos), [50000, -150000]);
  assert.throws(() => lerCSV("a;b\n1;2"), /colunas de data e valor/);
});

test("conciliação: sugere, dá baixa só no clique, não duplica e desfaz", () => {
  const db = novo();
  const cli = (nome: string, doc: string) => Number(db.prepare("INSERT INTO clientes (nome, documento) VALUES (?, ?)").run(nome, doc).lastInsertRowid);
  const pao = cli("Padaria Pão Bom", "12345678000195"), outra = cli("Oficina Torque", "99888777000166");
  const fat = db.prepare("INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento) VALUES (?, 2, 'Honorários dez', '2026-12', 45000, '2026-12-05')");
  const fPao = Number(fat.run(pao).lastInsertRowid), fOutra = Number(fat.run(outra).lastInsertRowid);
  const luz = Number(db.prepare("INSERT INTO despesas (categoria, descricao, fornecedor, competencia, valor_centavos, vencimento) VALUES ('Infra', 'Energia', 'Enel', '2026-12', 8990, '2026-12-06')").run().lastInsertRowid);

  const r = importarExtrato(db, "extrato.ofx", OFX, "Ana");
  assert.deepEqual([r.formato, r.lidos, r.novos], ["ofx", 3, 3]);
  assert.equal(importarExtrato(db, "extrato.ofx", OFX, "Ana").novos, 0, "reimportar não duplica");

  // importar NÃO baixa nada
  assert.equal((db.prepare("SELECT status FROM faturas WHERE id = ?").get(fPao) as { status: string }).status, "pendente");
  const [pix, conta, tarifa] = lancamentos(db, "pendente").sort((a, b) => a.id - b.id);
  assert.equal(pix.valor_centavos, 45000);

  const c = candidatos(db, pix);
  assert.deepEqual(c.map((x) => x.id), [fPao, fOutra], "o CNPJ no extrato põe a Padaria em primeiro");
  assert.equal(confianca(c), "alta");
  const cl = candidatos(db, conta);
  assert.deepEqual(cl.map((x) => [x.tipo, x.id]), [["despesa", luz]]);
  assert.deepEqual(candidatos(db, tarifa), []);

  assert.deepEqual(conciliar(db, pix.id, { tipo: "fatura", id: fPao }, "Ana"), { baixou: true });
  assert.deepEqual({ ...db.prepare("SELECT status, pago_em, forma_pagamento FROM faturas WHERE id = ?").get(fPao) }, { status: "paga", pago_em: "2026-12-05", forma_pagamento: "pix" });
  assert.throws(() => conciliar(db, pix.id, { tipo: "fatura", id: fOutra }, "Ana"), /já foi conciliado/);
  assert.throws(() => conciliar(db, conta.id, { tipo: "fatura", id: fOutra }, "Ana"), /Saída/);
  conciliar(db, conta.id, { tipo: "despesa", id: luz }, "Ana");
  assert.equal((db.prepare("SELECT status FROM despesas WHERE id = ?").get(luz) as { status: string }).status, "paga");
  ignorar(db, tarifa.id, "Ana");
  assert.equal(lancamentos(db, "pendente").length, 0);

  // fatura baixada à mão antes: só liga, e desfazer não mexe nela
  desfazer(db, pix.id);
  assert.equal((db.prepare("SELECT status FROM faturas WHERE id = ?").get(fPao) as { status: string }).status, "pendente");
  db.prepare("UPDATE faturas SET status = 'paga', pago_em = '2026-12-04' WHERE id = ?").run(fPao);
  const c2 = candidatos(db, pix);
  assert.ok(c2[0].jaPaga && c2[0].id === fPao);
  assert.deepEqual(conciliar(db, pix.id, { tipo: "fatura", id: fPao }, "Ana"), { baixou: false });
  desfazer(db, pix.id);
  assert.equal((db.prepare("SELECT pago_em FROM faturas WHERE id = ?").get(fPao) as { pago_em: string }).pago_em, "2026-12-04");
});

import { lancarComoDespesa, sugestaoDespesa } from "../src/lib/conciliacao.ts";

test("conciliação: lançar saída do extrato como despesa (e desfazer apaga)", () => {
  const db = novo();
  const cats = ["Infraestrutura", "Impostos", "Marketing", "Bancárias", "Outros"];
  assert.deepEqual(sugestaoDespesa({ descricao: "TARIFA PACOTE SERVICOS" }, cats), { fornecedor: "", descricao: "TARIFA PACOTE SERVICOS", categoria: "Bancárias" });
  assert.equal(sugestaoDespesa({ descricao: "PAGTO HOSTINGER INTERNATIONAL" }, cats).fornecedor, "HOSTINGER INTERNATIONAL");
  assert.equal(sugestaoDespesa({ descricao: "PAGTO HOSTINGER INTERNATIONAL" }, cats).categoria, "Infraestrutura");
  assert.equal(sugestaoDespesa({ descricao: "PIX ENVIADO GRAFICA RAPIDA 12345678000195" }, cats).fornecedor, "GRAFICA RAPIDA");
  assert.equal(sugestaoDespesa({ descricao: "PIX ENVIADO GRAFICA RAPIDA" }, cats).categoria, "Outros");
  assert.equal(sugestaoDespesa({ descricao: "PAGAMENTO DARF RECEITA FEDERAL" }, cats).categoria, "Impostos");

  importarExtrato(db, "e.ofx", OFX, "Ana");
  const [pix, , tarifa] = lancamentos(db, "pendente").sort((a, b) => a.id - b.id);
  assert.throws(() => lancarComoDespesa(db, pix.id, { categoria: "Outros", descricao: "x", fornecedor: null, sistemaId: null }, "Ana"), /Só saídas/);
  const id = lancarComoDespesa(db, tarifa.id, { categoria: "Bancárias", descricao: "Tarifa pacote", fornecedor: null, sistemaId: null }, "Ana");
  assert.deepEqual({ ...db.prepare("SELECT categoria, competencia, valor_centavos, vencimento, status, pago_em FROM despesas WHERE id = ?").get(id) },
    { categoria: "Bancárias", competencia: "2026-12", valor_centavos: 1250, vencimento: "2026-12-06", status: "paga", pago_em: "2026-12-06" });
  assert.ok(lancamentos(db, "conciliado").some((l) => l.id === tarifa.id && l.despesa_id === id && l.baixou === 2));
  assert.throws(() => lancarComoDespesa(db, tarifa.id, { categoria: "Bancárias", descricao: "de novo", fornecedor: null, sistemaId: null }, "Ana"), /já foi conciliado/);
  desfazer(db, tarifa.id);
  assert.equal(db.prepare("SELECT 1 FROM despesas WHERE id = ?").get(id), undefined);
  assert.ok(lancamentos(db, "pendente").some((l) => l.id === tarifa.id));
});

import {
  definirDocumentosDoCliente, gerarListaDoMes, listaDoMes, marcarItem, marcarTudoRecebido, montarPedido, pendentesAntesDe, referenciaEm,
  registrarPedido, sugeridosDocs, tiposDocumento,
} from "../src/lib/documentos.ts";
import { MODELO_DOCUMENTOS } from "../src/lib/config.ts";

test("documentos: lista do mês, pedido pronto e recebimento manual", () => {
  const db = novo();
  assert.equal(referenciaEm({ periodicidade: "mensal", mes: null }, "2027-01"), "2026-12");
  assert.equal(referenciaEm({ periodicidade: "anual", mes: 3 }, "2027-03"), "2026");
  assert.equal(referenciaEm({ periodicidade: "anual", mes: 3 }, "2027-04"), null);

  const emp = Number(db.prepare("INSERT INTO clientes (nome, documento, telefone, regime) VALUES ('Padaria Pão Bom', '12345678000195', '11987654321', 'sn')").run().lastInsertRowid);
  const pf = Number(db.prepare("INSERT INTO clientes (nome, documento, regime) VALUES ('Maria Silva', '12345678909', 'pf')").run().lastInsertRowid);
  const sn = sugeridosDocs(db, "sn");
  assert.ok(sn.length >= 4);
  definirDocumentosDoCliente(db, emp, sn);
  definirDocumentosDoCliente(db, pf, sugeridosDocs(db, "pf"));

  // dezembro: só os mensais (o IR da pessoa física é pedido em março)
  assert.equal(gerarListaDoMes(db, "2026-12"), sn.filter((id) => tiposDocumento(db).find((t) => t.id === id)!.periodicidade === "mensal").length);
  assert.equal(gerarListaDoMes(db, "2026-12"), 0, "gerar de novo não duplica");
  let l = listaDoMes(db, "2026-12");
  assert.deepEqual(l.map((c) => c.nome), ["Padaria Pão Bom"]);
  const c = l[0];
  assert.ok(c.itens.every((i) => i.referencia === "2026-11"));

  const extrato = c.itens.find((i) => i.nome === "Extratos bancários")!;
  marcarItem(db, extrato.id, "recebido", "Bia");
  const cartao = c.itens.find((i) => /cartão/.test(i.nome))!;
  marcarItem(db, cartao.id, "dispensado", "Bia");
  l = listaDoMes(db, "2026-12");
  const txt = montarPedido(MODELO_DOCUMENTOS, l[0], "2026-12", 5);
  assert.match(txt, /^Olá, Padaria Pão Bom!/);
  assert.match(txt, /contabilidade de novembro de 2026/);
  assert.match(txt, /até 05\/12\/2026/);
  assert.match(txt, /• Notas fiscais de venda \/ serviço \(XML ou PDF/);
  assert.doesNotMatch(txt, /Extratos|maquininha/, "só o que falta");

  registrarPedido(db, emp, "2026-12", "whatsapp", "Bia");
  l = listaDoMes(db, "2026-12");
  assert.equal(l[0].pedidos, 1);
  assert.equal(pendentesAntesDe(db, "2027-01"), l[0].pendentes);
  assert.equal(marcarTudoRecebido(db, emp, "2026-12", "Bia"), l[0].pendentes);
  assert.equal(listaDoMes(db, "2026-12")[0].pendentes, 0);
  marcarItem(db, extrato.id, "pendente", "Bia");
  assert.equal(listaDoMes(db, "2026-12")[0].pendentes, 1);

  // março: o IR da pessoa física entra, com o ano anterior, e o nome vira só o primeiro
  gerarListaDoMes(db, "2027-03");
  const m = listaDoMes(db, "2027-03").find((x) => x.nome === "Maria Silva")!;
  assert.deepEqual(m.itens.map((i) => i.referencia), ["2026"]);
  assert.match(montarPedido(MODELO_DOCUMENTOS, m, "2027-03", 5), /^Olá, Maria! .*contabilidade de 2026/s);

  const t = linhaDoTempo(db, emp).map((e) => e.texto).join(" | ");
  assert.match(t, /Pedido de documentos de 2026-12 por whatsapp \(Bia\)/);
  assert.match(t, /Recebido: Notas fiscais/);
});

import { temEquipe } from "../src/lib/usuarios.ts";

test("uso individual: com uma pessoa só, sem nomes na linha do tempo", () => {
  const db = novo();
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash, papel) VALUES ('Dono', 'dono@x', 'x', 'admin')").run();
  assert.equal(temEquipe(db), false, "só o dono");
  const c = Number(db.prepare("INSERT INTO clientes (nome) VALUES ('X')").run().lastInsertRowid);
  registrarPedido(db, c, "2026-12", "whatsapp", "Administrador");
  const ped = (n: boolean) => linhaDoTempo(db, c, 25, n).find((e) => e.tipo === "documento")!.texto;
  assert.match(ped(true), /\(Administrador\)/);
  assert.doesNotMatch(ped(false), /Administrador/);
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash, papel) VALUES ('Bia', 'bia@x', 'x', 'atendimento')").run();
  assert.equal(temEquipe(db), true);
  db.prepare("UPDATE usuarios SET ativo = 0 WHERE email = 'bia@x'").run();
  assert.equal(temEquipe(db), false, "usuário desativado não conta");
});

import {
  adiarReajuste, aplicarReajuste, cancelarAdiamento, desfazerReajuste, listaReajustes, montarAviso, registrarAviso, valorNaCompetencia, valorSugerido,
} from "../src/lib/reajuste.ts";
import { MODELO_REAJUSTE } from "../src/lib/config.ts";

test("reajuste anual: lista, aviso, aplicar a partir de um mês, adiar e desfazer", () => {
  const db = novo();
  assert.equal(valorSugerido(45000, 4.5), 47000); // 470,25 -> 470,00
  assert.equal(valorSugerido(45000, 0), 45000);
  assert.equal(valorSugerido(1990, 4.5), 2080, "abaixo de R$ 100 fica nos centavos");
  assert.match(montarAviso(MODELO_REAJUSTE, { cliente: "A", documento: null, plano: "P", valor: 1990 }, 2500, "2027-01", "IPCA", 4.5), /\(25,63%\)/, "valor diferente do índice: mostra o aumento de fato");

  const cli = Number(db.prepare("INSERT INTO clientes (nome, documento, telefone) VALUES ('Padaria Pão Bom', '12345678000195', '11987654321')").run().lastInsertRowid);
  const nova = Number(db.prepare("INSERT INTO clientes (nome) VALUES ('Cliente Novo')").run().lastInsertRowid);
  const ass = Number(db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, dia_vencimento, inicio) VALUES (?, 2, 'Simples', 45000, 'mensal', 10, '2025-06-01')").run(cli).lastInsertRowid);
  db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, inicio) VALUES (?, 2, 'MEI', 20000, 'mensal', '2026-09-01')").run(nova);
  const site = Number(db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, inicio, externo_id) VALUES (?, 1, 'Portal', 9900, 'mensal', '2025-01-01', 'ext-1')").run(cli).lastInsertRowid);
  gerarFaturasDoMes(db, "2026-12");
  gerarFaturasDoMes(db, "2027-01");

  let l = listaReajustes(db, "2026-12-04", 4.5);
  const p = l.find((x) => x.assinatura_id === ass)!;
  assert.deepEqual([p.situacao, p.meses, p.sugerido, p.desde], ["reajustar", 18, 47000, "2025-06"]);
  assert.equal(l.find((x) => x.plano === "MEI")!.situacao, "em_dia");

  const txt = montarAviso(MODELO_REAJUSTE, p, 47000, "2027-01", "IPCA", 4.5);
  assert.match(txt, /^Olá, Padaria Pão Bom!/);
  assert.match(txt, /IPCA acumulado dos últimos 12 meses \(4,5%\)/);
  assert.match(txt, /A partir de janeiro de 2027, o valor passa de R\$\s?450,00 para R\$\s?470,00/);

  registrarAviso(db, ass, 47000, "Dono");
  assert.ok(listaReajustes(db, "2026-12-04", 4.5).find((x) => x.assinatura_id === ass)!.avisadoEm);

  // aplicar a partir de fevereiro: dezembro e janeiro (já gerados) ficam; fevereiro em diante sai com o novo
  assert.throws(() => aplicarReajuste(db, ass, 45000, "2027-02", "IPCA", "Dono"), /igual ao atual/);
  const r = aplicarReajuste(db, ass, 47000, "2027-02", "IPCA", "Dono");
  assert.deepEqual([r.alterouValor, r.faturas], [true, 0]);
  assert.equal(valorNaCompetencia(db, { id: ass, valor_centavos: 47000 }, "2027-01"), 45000);
  gerarFaturasDoMes(db, "2027-02");
  const v = (c: string) => (db.prepare("SELECT valor_centavos FROM faturas WHERE assinatura_id = ? AND competencia = ?").get(ass, c) as { valor_centavos: number }).valor_centavos;
  assert.deepEqual([v("2026-12"), v("2027-01"), v("2027-02")], [45000, 45000, 47000]);
  assert.equal(listaReajustes(db, "2026-12-04", 4.5).find((x) => x.assinatura_id === ass)!.situacao, "em_dia");

  // desfazer volta o valor e a fatura pendente que já tinha saído com o novo
  const id = (db.prepare("SELECT id FROM reajustes WHERE situacao = 'aplicado'").get() as { id: number }).id;
  desfazerReajuste(db, id);
  assert.equal((db.prepare("SELECT valor_centavos FROM assinaturas WHERE id = ?").get(ass) as { valor_centavos: number }).valor_centavos, 45000);
  assert.equal(v("2027-02"), 45000);

  // aplicar com faturas futuras já geradas: atualiza as pendentes da competência em diante
  assert.equal(aplicarReajuste(db, ass, 47000, "2027-01", "IPCA", "Dono").faturas, 2);
  assert.deepEqual([v("2026-12"), v("2027-01"), v("2027-02")], [45000, 47000, 47000]);

  // assinatura do site: só registra (a sincronização é dona do valor)
  const rs = aplicarReajuste(db, site, 10500, "2027-01", "IPCA", "Dono");
  assert.equal(rs.alterouValor, false);
  assert.equal((db.prepare("SELECT valor_centavos FROM assinaturas WHERE id = ?").get(site) as { valor_centavos: number }).valor_centavos, 9900);
  assert.equal(listaReajustes(db, "2026-12-04", 4.5).find((x) => x.assinatura_id === site)!.situacao, "em_dia");

  // adiar tira da lista até a data; cancelar volta
  const outra = Number(db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, inicio) VALUES (?, 2, 'Folha', 30000, 'mensal', '2025-01-01')").run(nova).lastInsertRowid);
  adiarReajuste(db, outra, "2027-03", "pediu para março", "Dono");
  l = listaReajustes(db, "2026-12-04", 4.5);
  assert.deepEqual([l.find((x) => x.assinatura_id === outra)!.situacao, l.find((x) => x.assinatura_id === outra)!.adiadoMotivo], ["adiado", "pediu para março"]);
  assert.equal(listaReajustes(db, "2027-03-02", 4.5).find((x) => x.assinatura_id === outra)!.situacao, "reajustar", "na data volta");
  cancelarAdiamento(db, outra);
  assert.equal(listaReajustes(db, "2026-12-04", 4.5).find((x) => x.assinatura_id === outra)!.situacao, "reajustar");
});

import { atividadeDoWhatsApp, avaliarRisco, marcarTudoCerto, mensagemContato, registrarConversa, voltarParaLista } from "../src/lib/risco.ts";

test("clientes em risco: sinais de pagamento, documentos, plano e conversa", () => {
  const db = novo();
  const cli = (nome: string, doc: string | null, tel: string | null) => Number(db.prepare("INSERT INTO clientes (nome, documento, telefone) VALUES (?, ?, ?)").run(nome, doc, tel).lastInsertRowid);
  const ass = (c: number, plano: string, v: number, status = "ativa", fim: string | null = null) =>
    Number(db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, inicio, status, fim) VALUES (?, 2, ?, ?, 'mensal', '2025-01-01', ?, ?)").run(c, plano, v, status, fim).lastInsertRowid);
  const fat = db.prepare("INSERT INTO faturas (cliente_id, sistema_id, assinatura_id, descricao, competencia, valor_centavos, vencimento, status, pago_em) VALUES (?, 2, ?, 'Hon', ?, ?, ?, ?, ?)");

  const ruim = cli("Padaria Pão Bom", "12345678000195", "(11) 98765-4321");
  const a1 = ass(ruim, "Simples", 45000);
  fat.run(ruim, a1, "2026-08", 45000, "2026-08-10", "paga", "2026-08-25");
  fat.run(ruim, a1, "2026-09", 45000, "2026-09-10", "paga", "2026-09-20");
  fat.run(ruim, a1, "2026-10", 40000, "2026-10-10", "paga", "2026-10-10");
  const venc = Number(fat.run(ruim, a1, "2026-11", 40000, "2026-11-01", "pendente", null).lastInsertRowid);
  registrarContato(db, venc, { id: 1, nome: "Eu" }, "whatsapp", null);
  registrarContato(db, venc, { id: 1, nome: "Eu" }, "whatsapp", null);
  const tipo = (db.prepare("SELECT id FROM documentos_tipos LIMIT 1").get() as { id: number }).id;
  db.prepare("INSERT INTO documentos_itens (cliente_id, tipo_id, mes, referencia) VALUES (?, ?, '2026-10', '2026-09')").run(ruim, tipo);

  const bom = cli("Maria Silva", "12345678909", "11911112222");
  const a2 = ass(bom, "IRPF", 20000);
  fat.run(bom, a2, "2026-11", 20000, "2026-11-10", "paga", "2026-11-05");
  const saindo = cli("Oficina Torque", null, null);
  ass(saindo, "Folha", 30000, "cancelada", "2026-11-20");
  ass(saindo, "Simples", 30000);
  const antigo = cli("Ex-cliente", null, null);
  ass(antigo, "Simples", 30000, "cancelada", "2025-03-01");

  const atividade = [
    { id: 1, cliente_id: null, documento: "12345678000195", telefone: "5511987654321", ultima_recebida_em: "2026-08-01 10:00:00", ultima_enviada_em: "2026-12-01", sem_resposta: 4 },
    { id: 2, cliente_id: null, documento: null, telefone: "5511911112222", ultima_recebida_em: "2026-12-01 09:00:00", ultima_enviada_em: "2026-12-01", sem_resposta: 0 },
  ];
  const r = avaliarRisco(db, "2026-12-10", atividade);
  assert.deepEqual(r.map((c) => c.nome), ["Padaria Pão Bom", "Oficina Torque", "Maria Silva"], "ex-cliente antigo fica de fora");
  const p = r[0];
  assert.equal(p.nivel, "alto");
  const textos = p.sinais.map((s) => s.texto).join(" | ");
  assert.match(textos, /1 fatura em atraso há 39 dias/);
  assert.match(textos, /pagou com atraso 3 de 4 faturas/);
  assert.match(textos, /cobrado 2 vezes sem pagar/);
  assert.match(textos, /1 documento que não chegou \(pedido desde out\/26\)/);
  assert.match(textos, /Simples baixou de R\$\s?450,00 para R\$\s?400,00 em out\/26/);
  assert.match(textos, /não escreve no WhatsApp há 131 dias/);
  assert.match(textos, /4 mensagens suas sem resposta/);
  assert.deepEqual([r[1].nivel, r[1].sinais[0].texto], ["medio", "cancelou Folha em 20/11/2026"]);
  assert.deepEqual([r[2].nivel, r[2].pontos], ["baixo", 0]);
  // sem WhatsApp: os outros sinais continuam
  assert.ok(!avaliarRisco(db, "2026-12-10", null)[0].sinais.some((s) => s.tipo === "conversa"));

  registrarConversa(db, ruim, "vai pagar dia 20", "Eu");
  marcarTudoCerto(db, ruim, "2027-01-31", "combinado", "Eu");
  const depois = avaliarRisco(db, "2026-12-10", atividade)[0];
  assert.equal(depois.tudoCertoAte, "2027-01-31");
  assert.equal(depois.ultimaConversa?.observacao, "vai pagar dia 20");
  assert.equal(avaliarRisco(db, "2027-02-01", atividade)[0].tudoCertoAte, null, "passou a data: volta");
  voltarParaLista(db, ruim);
  assert.equal(avaliarRisco(db, "2026-12-10", atividade)[0].tudoCertoAte, null);
  assert.match(mensagemContato({ nome: "Maria Silva", documento: "12345678909" }), /^Olá, Maria!/);

  // a atividade vem das conversas da Central
  assert.equal(atividadeDoWhatsApp(db), null);
  const wa = Number(db.prepare("INSERT INTO wa_contatos (chave, telefone, cliente_id, tipo) VALUES ('k', '5511987654321', ?, 'cliente')").run(ruim).lastInsertRowid);
  const m = db.prepare("INSERT INTO wa_mensagens (contato_id, de, texto, situacao, em) VALUES (?, ?, 'x', ?, ?)");
  m.run(wa, "contato", "recebida", "2026-08-01T10:00:00.000Z");
  for (const [d, sit] of [["2026-11-01", "enviada"], ["2026-11-10", "lida"], ["2026-11-20", "entregue"], ["2026-11-25", "falhou"]]) m.run(wa, "escritorio", sit, `${d}T10:00:00.000Z`);
  const at = atividadeDoWhatsApp(db)!.find((x) => x.id === wa)!;
  assert.deepEqual([at.cliente_id, at.sem_resposta], [ruim, 3], "a que falhou não conta");
  assert.match(avaliarRisco(db, "2026-12-10", [at]).find((x) => x.nome === "Padaria Pão Bom")!.sinais.map((x) => x.texto).join(), /não escreve no WhatsApp há 131 dias/);
});

import {
  atualizarIndicacao, candidatosAPedir, indicacoesDoCliente, listarIndicacoes, mensagemAgradecimento, rankingIndicadores, registrarAgradecimento,
  registrarIndicacao, registrarPedidoIndicacao,
} from "../src/lib/indicacoes.ts";

test("indicações: registro, ranking, agradecimento e a quem pedir", () => {
  const db = novo();
  const cli = (nome: string, doc: string | null, inicio: string, valor: number) => {
    const id = Number(db.prepare("INSERT INTO clientes (nome, documento) VALUES (?, ?)").run(nome, doc).lastInsertRowid);
    db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, inicio) VALUES (?, 2, 'Hon', ?, 'mensal', ?)").run(id, valor, inicio);
    return id;
  };
  const maria = cli("Maria Silva", "12345678909", "2025-01-01", 20000);
  const padaria = cli("Padaria", null, "2026-10-01", 45000);
  const oficina = cli("Oficina", null, "2026-11-01", 30000);
  const base = { indicadoTelefone: null, observacao: null, usuario: "Eu", indicadorNome: null, indicadoNome: null };

  assert.throws(() => registrarIndicacao(db, { ...base, indicadorClienteId: maria, indicadoClienteId: maria, data: "2026-09-20", situacao: "em_conversa" }), /a si mesmo/);
  registrarIndicacao(db, { ...base, indicadorClienteId: maria, indicadoClienteId: padaria, data: "2026-09-20", situacao: "em_conversa" });
  const lead = registrarIndicacao(db, { ...base, indicadorClienteId: maria, indicadoClienteId: null, indicadoNome: "Salão da Ana", data: "2026-11-15", situacao: "em_conversa" });
  registrarIndicacao(db, { ...base, indicadorClienteId: null, indicadorNome: "João do Banco", indicadoClienteId: oficina, data: "2026-10-20", situacao: "em_conversa" });

  let l = listarIndicacoes(db);
  assert.equal(l.find((i) => i.indicado === "Padaria")!.situacao, "virou_cliente", "indicado já cliente conta como virou cliente");
  assert.equal(l.find((i) => i.indicado === "Padaria")!.mensal, 45000);

  let r = rankingIndicadores(db);
  assert.deepEqual(r.map((x) => [x.nome, x.indicacoes, x.viraram, x.mensal, x.aAgradecer]), [["Maria Silva", 2, 1, 45000, 1], ["João do Banco", 1, 1, 30000, 1]]);
  assert.match(mensagemAgradecimento(r[0]), /^Olá, Maria! .*os clientes que você me indicou/s);
  assert.match(mensagemAgradecimento(r[1]), /indicação de Oficina/);

  registrarAgradecimento(db, r[0].chave, "desconto", "10% em janeiro", "Eu");
  registrarAgradecimento(db, r[1].chave, "mensagem", null, "Eu");
  r = rankingIndicadores(db);
  assert.deepEqual(r.map((x) => [x.aAgradecer, x.agradecidoForma]), [[0, "desconto"], [0, "mensagem"]]);
  // o lead da Maria fecha depois do agradecimento: volta a ter o que agradecer
  const novo2 = cli("Salão da Ana", null, "2026-12-01", 15000);
  db.prepare("UPDATE indicacoes SET data = '2099-01-01' WHERE id = ?").run(lead);
  atualizarIndicacao(db, lead, "virou_cliente", novo2);
  r = rankingIndicadores(db);
  assert.deepEqual([r[0].nome, r[0].viraram, r[0].mensal, r[0].aAgradecer], ["Maria Silva", 2, 60000, 1]);

  const f = indicacoesDoCliente(db, padaria);
  assert.equal(f.indicadoPor?.nome, "Maria Silva");
  assert.equal(indicacoesDoCliente(db, maria).indicou.length, 2);
  const t = linhaDoTempo(db, maria).map((e) => e.texto).join(" | ");
  assert.match(t, /Indicou Padaria \(virou cliente\)/);
  assert.match(t, /Agradecido pela indicação \(desconto\): 10% em janeiro/);
  assert.match(linhaDoTempo(db, padaria).map((e) => e.texto).join(" | "), /Veio por indicação de Maria Silva/);

  // pedir: só quem está há 6+ meses e sem risco; some por 6 meses depois de pedir
  let c = candidatosAPedir(db, "2026-12-10");
  assert.deepEqual(c.map((x) => [x.nome, x.jaIndicou]), [["Maria Silva", 2]]);
  db.prepare("INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento) VALUES (?, 2, 'x', '2026-11', 20000, '2026-11-10')").run(maria);
  assert.equal(candidatosAPedir(db, "2026-12-10").length, 0, "em atraso não entra");
  db.prepare("UPDATE faturas SET status = 'paga', pago_em = '2026-11-10' WHERE cliente_id = ?").run(maria);
  registrarPedidoIndicacao(db, maria, "Eu");
  c = candidatosAPedir(db, new Date().toISOString().slice(0, 10));
  assert.ok(!c.some((x) => x.id === maria));
});

test("cadastro: CPF/CNPJ, máscara de telefone e CEP", async () => {
  const { cpfValido, cnpjValido, tipoDocumento, mascaraTelefone, mascaraCep, telefoneValido } = await import("../src/lib/formatos.ts");
  assert.ok(cpfValido("529.982.247-25"));
  assert.ok(!cpfValido("529.982.247-24"));
  assert.ok(!cpfValido("111.111.111-11"));
  assert.ok(cnpjValido("11.222.333/0001-81"));
  assert.ok(!cnpjValido("11.222.333/0001-82"));
  assert.equal(tipoDocumento("11222333000181"), "cnpj");
  assert.equal(tipoDocumento("12345678000190"), null);
  assert.equal(mascaraTelefone("27999998888"), "(27) 99999-8888");
  assert.equal(mascaraTelefone("2733334444"), "(27) 3333-4444");
  assert.equal(mascaraTelefone("+55 27 99999 8888"), "(27) 99999-8888");
  assert.equal(mascaraTelefone("279"), "(27) 9");
  assert.equal(mascaraCep("29100000"), "29100-000");
  assert.ok(telefoneValido("(27) 99999-8888"));
  assert.ok(!telefoneValido("9999-8888"));
});

test("cadastro: o que falta, edição em lote sem duplicar obrigações e horas por regime", async () => {
  const { aplicarObrigacoesPadrao, clientesComFaltas, definirHoras, definirRegime, pendenciasCadastro } = await import("../src/lib/cadastro.ts");
  const { rentabilidade } = await import("../src/lib/analise.ts");
  const db = novo();
  const ins = db.prepare(`INSERT INTO clientes (nome, documento, email, telefone) VALUES (?, ?, ?, ?)`);
  const a = Number(ins.run("Padaria", "11222333000181", "p@x.com", "27999998888").lastInsertRowid);
  const b = Number(ins.run("Ana", "52998224725", null, null).lastInsertRowid);
  db.prepare(`UPDATE clientes SET cep='29100000', logradouro='Rua A', numero='10', bairro='Centro', municipio_ibge='3205200' WHERE id = ?`).run(a);
  const port = portal(db);
  for (const [c, v] of [[a, 50000], [b, 10000]]) db.prepare(`INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, inicio) VALUES (?, ?, 'p', ?, '2026-01-01')`).run(c, port.id, v);

  let p = Object.fromEntries(pendenciasCadastro(db, {}).map((i) => [i.chave, i.qtd]));
  assert.deepEqual(p, { regime: 2, whatsapp: 1, obrigacoes: 2, horas: 2, nota: 1 });

  assert.equal(definirRegime(db, [a, b], "sn"), 2);
  assert.throws(() => definirRegime(db, [a], "xx"));
  // marca uma obrigação à mão; aplicar o padrão não duplica nem apaga
  const tipoSn = (db.prepare(`SELECT id FROM obrigacoes_tipos WHERE sigla = 'PGDAS-D'`).get() as { id: number }).id;
  const extra = (db.prepare(`SELECT id FROM obrigacoes_tipos WHERE sigla = 'IRPF'`).get() as { id: number }).id;
  db.prepare(`INSERT INTO obrigacoes_cliente VALUES (?, ?), (?, ?)`).run(a, tipoSn, a, extra);
  const r1 = aplicarObrigacoesPadrao(db, [a, b]);
  const nSn = (db.prepare(`SELECT COUNT(*) n FROM obrigacoes_tipos WHERE ativo = 1 AND ',' || regimes || ',' LIKE '%,sn,%'`).get() as { n: number }).n;
  assert.equal(r1.acrescentadas, (nSn - 1) + nSn);
  assert.equal(aplicarObrigacoesPadrao(db, [a, b]).acrescentadas, 0);
  assert.equal((db.prepare(`SELECT COUNT(*) n FROM obrigacoes_cliente WHERE cliente_id = ?`).get(a) as { n: number }).n, nSn + 1);

  // horas: estimativa do regime vale quando o cliente não tem as dele
  p = Object.fromEntries(pendenciasCadastro(db, { sn: 4 }).map((i) => [i.chave, i.qtd]));
  assert.equal(p.horas, undefined);
  definirHoras(db, [a], 10);
  const rent = rentabilidade(db, { valorHoraMeta: 0, indicePct: 0, horasPadrao: { sn: 4 } });
  const la = rent.linhas.find((l) => l.id === a)!, lb = rent.linhas.find((l) => l.id === b)!;
  assert.equal(la.horas, 10); assert.equal(la.horasEstimadas, false);
  assert.equal(lb.horas, 4); assert.equal(lb.horasEstimadas, true); assert.equal(lb.porHora, 2500);
  assert.deepEqual(clientesComFaltas(db, { sn: 4 }).find((c) => c.id === b)!.faltas, ["whatsapp", "nota"]);
});

test("migrações reversíveis: sobem uma vez e desfazem", async () => {
  const { aplicarMigracoes, desfazerMigracao, listarMigracoes } = await import("../src/lib/migracoes.ts");
  const db = novo();
  const cols = () => (db.prepare(`PRAGMA table_info(clientes)`).all() as { name: string }[]).map((c) => c.name);
  assert.ok(cols().includes("municipio_ibge"));
  assert.ok(listarMigracoes(db).every((m) => m.aplicada_em));
  assert.deepEqual(desfazerMigracao(db, "001-endereco-clientes"), ["031-visitas-do-site", "030-despesas-portal-pagas", "029-despesas-portal", "028-whatsapp-unico", "027-whatsapp", "026-ajuste-prazos", "025-contratos", "024-marketing-postagens", "023-status-de-origem", "022-pedidos-whatsapp", "021-portal-cliente", "020-nfe-distribuicao", "019-arquivos-recebidos", "018-fechamento", "017-certidoes", "016-governo", "015-guias", "014-contrato-ajuda", "013-backups", "012-acesso", "011-links-site", "010-contrato-govbr", "009-proposta-lead", "008-nps", "007-propostas", "006-vendas", "005-vencimentos", "004-projecao", "003-inter", "002-nfse", "001-endereco-clientes"]); // desfaz a pedida e as posteriores
  assert.ok(!cols().includes("cep"));
  aplicarMigracoes(db);
  assert.ok(cols().includes("cep"));
  aplicarMigracoes(db); // de novo: não faz nada
});
