/**
 * Simula a API do Portal para testar a sincronização (PULL) da Central.
 *   npm run portal-mock      -> http://localhost:4010
 * Na Central: Integrações > Portal > URL base = http://localhost:4010 , token = teste
 */
import http from "node:http";

const dados = {
  clientes: [
    { id: "101", nome: "Loja Exemplo ME", documento: "11.222.333/0001-44", email: "loja@exemplo.com", ativo: true },
    { id: "102", nome: "Maria Exemplo", documento: "987.654.321-00", email: "maria@exemplo.com", ativo: true },
  ],
  assinaturas: [
    { id: "A1", cliente_id: "101", plano: "Essencial", valor: "189,00", ciclo: "mensal", dia_vencimento: 10, inicio: "2026-01-01", status: "ativa" },
    { id: "A2", cliente_id: "102", plano: "Profissional", valor_centavos: 34900, ciclo: "mensal", dia_vencimento: 20, inicio: "2026-03-01", status: "ativa" },
  ],
  faturas: [
    { id: "F900", cliente_id: "101", assinatura_id: "A1", descricao: "Mensalidade nov/26", competencia: "2026-11", valor: 189, vencimento: "2026-11-10", status: "paga", pago_em: "2026-11-09", forma_pagamento: "pix" },
  ],
};

const porta = Number(process.env.PORT || 4010);
http.createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${process.env.TOKEN || "teste"}`) {
    res.writeHead(401).end("{}");
    return;
  }
  const recurso = req.url?.split("?")[0].replace(/^.*\/central\//, "");
  if (!recurso || !(recurso in dados)) { res.writeHead(404).end("{}"); return; }
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: dados[recurso] }));
}).listen(porta, () => console.log(`Portal mock em http://localhost:${porta} (token: ${process.env.TOKEN || "teste"})`));
