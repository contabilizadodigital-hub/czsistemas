import { test } from "node:test";
import assert from "node:assert/strict";
import { mesmaOrigem, urlLocal } from "../src/lib/rotas.ts";

const pedido = (h: Record<string, string>) => new Request("http://127.0.0.1:3000/obrigacoes/guias", { method: "POST", headers: h });

test("rotas: no pacote (servidor em 127.0.0.1, navegador em localhost) a origem confere pelo Host", () => {
  assert.equal(mesmaOrigem(pedido({ host: "localhost:3000", origin: "http://localhost:3000" })), true);
  assert.equal(mesmaOrigem(pedido({ host: "localhost:3000", origin: "http://site-malicioso.com" })), false);
  assert.equal(mesmaOrigem(pedido({ host: "localhost:3000" })), true);
  assert.equal(mesmaOrigem(pedido({ host: "localhost:3000", origin: "lixo" })), false);
  assert.equal(urlLocal(pedido({ host: "localhost:3000" }), "/obrigacoes?aba=guias").href, "http://localhost:3000/obrigacoes?aba=guias");
  assert.equal(urlLocal(pedido({ host: "192.168.0.10:3000" }), "/x").host, "192.168.0.10:3000");
});
