import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { causaDaRede } from "../src/lib/erro-rede.ts";
import { ErroInter, InterApi, transporteMtls } from "../src/lib/inter/api.ts";

const S = "o servidor do Inter";
const erro = (code: string, message = "") => Object.assign(new Error(message), { code });

test("erro de rede: servidor com vários IPs fora do ar (AggregateError sem mensagem) mostra a causa", async () => {
  const e = await new Promise<Error>((ok) => {
    const lookup = (_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) => cb(null, [{ address: "127.0.0.1", family: 4 }, { address: "127.0.0.2", family: 4 }]);
    https.request("https://inter.test:1/", { lookup: lookup as never }).on("error", ok).end();
  });
  assert.equal(e.constructor.name, "AggregateError");
  assert.equal(e.message, "", "é este o caso da mensagem vazia");
  assert.match(causaDaRede(e, S), /^o servidor do Inter recusou a conexão\..*\(ECONNREFUSED\)\.$/);
});

test("erro de rede: cada causa em português, e o que já veio explicado fica como está", () => {
  assert.match(causaDaRede(new AggregateError([erro("ENETUNREACH"), erro("ETIMEDOUT")], ""), S), /^o servidor do Inter não respondeu\..*ETIMEDOUT/);
  assert.match(causaDaRede(new TypeError("fetch failed", { cause: erro("ENOTFOUND") }), S), /^não encontrei o servidor do Inter/);
  assert.match(causaDaRede(erro("ECONNRESET", "socket hang up"), S), /fechou a conexão/);
  assert.match(causaDaRede(erro("SELF_SIGNED_CERT_IN_CHAIN"), S), /^não consegui confirmar a identidade/);
  assert.match(causaDaRede(erro("ERR_SSL_TLSV1_ALERT_UNKNOWN_CA"), S), /certificado e a chave são deste ambiente/);
  assert.equal(causaDaRede(new ErroInter("O Inter recusou as credenciais.", 401), S), "O Inter recusou as credenciais.");
  assert.equal(causaDaRede(new Error(""), S), "o servidor do Inter não respondeu.");
});

test("Inter: servidor que aceita a conexão e não responde vira mensagem clara", async () => {
  const abertas: net.Socket[] = [];
  const srv = net.createServer((s) => { abertas.push(s); s.on("error", () => {}); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  try {
    const t = transporteMtls("", "", 200);
    await assert.rejects(() => t({ metodo: "GET", url: `https://127.0.0.1:${(srv.address() as net.AddressInfo).port}/`, cabecalhos: {} }), /^Error: o servidor do Inter não respondeu\./);
  } finally { abertas.forEach((s) => s.destroy()); srv.close(); }
});

test("Inter: sem resposta ao gerar boleto manda conferir no banco, sem sugerir repetir", async () => {
  const api = (falha: Error) => new InterApi({ ambiente: "sandbox", clientId: "a", clientSecret: "b", transporte: async (p) => {
    if (p.url.endsWith("/oauth/v2/token")) return { status: 200, corpo: JSON.stringify({ access_token: "tk", expires_in: 3600 }) };
    throw new Error("falhou", { cause: falha });
  } });
  const corpo = {} as never;
  await assert.rejects(() => api(erro("ETIMEDOUT")).emitir(corpo), /confira no Internet Banking/);
  await assert.rejects(() => api(erro("ECONNRESET")).emitir(corpo), /confira no Internet Banking/);
  await assert.rejects(() => api(erro("ECONNREFUSED")).emitir(corpo), /^Error: falhou$/);
});

test("links fixos das telas: nenhum aponta para endereço que não existe", () => {
  const arquivos = (fs.readdirSync("src", { recursive: true }) as string[]).map((f) => path.join("src", f));
  const rotas = arquivos.filter((f) => /[\\/]app[\\/].*(page\.tsx|route\.ts)$/.test(f)).map((f) => path.dirname(f).replaceAll("\\", "/").replace(/^src\/app/, "").replace(/\/\([^)]*\)/g, "") || "/")
    .map((r) => new RegExp(`^${r.replace(/\[[^\]]+\]/g, "[^/]+")}$`));
  const quebrados = arquivos.filter((f) => /\.tsx?$/.test(f)).flatMap((f) =>
    [...fs.readFileSync(f, "utf8").matchAll(/(?:href=|href: |redirect\(|irPara\()\{?["`](\/[^"`$?#]*)["`?#]/g)].map((m) => m[1].replace(/(.)\/$/, "$1"))
      .filter((l) => !rotas.some((r) => r.test(l)) && !fs.existsSync(path.join("public", l))).map((l) => `${l} em ${f}`));
  assert.deepEqual(quebrados, []);
});
