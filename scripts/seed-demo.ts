/**
 * Popula a Central com dados de demonstração (clientes, assinaturas, despesas e 6 meses de histórico).
 * Uso: npm run seed            (usa DATABASE_PATH ou ./data/central.db)
 * Não roda se já houver clientes, para não misturar com dados reais.
 */
import path from "node:path";
import { abrirBanco } from "../src/lib/db.ts";
import { gerarFaturasDoMes, lancarDespesasDoMes } from "../src/lib/financeiro.ts";
import { hoje, mesAtual, somarMeses } from "../src/lib/util.ts";

const db = abrirBanco(process.env.DATABASE_PATH || path.join(process.cwd(), "data", "central.db"));
const ja = db.prepare("SELECT COUNT(*) q FROM clientes").get() as { q: number };
if (ja.q > 0) {
  console.log("Banco já tem clientes; seed ignorado.");
  process.exit(0);
}

const sis = Object.fromEntries((db.prepare("SELECT id, slug FROM sistemas").all() as { id: number; slug: string }[]).map((s) => [s.slug, s.id]));
const inicio = `${somarMeses(mesAtual(), -6)}-01`;

const clientes: [string, string, string, string, number, string][] = [
  ["Padaria Pão Dourado Ltda", "12345678000190", "financeiro@paodourado.com.br", "portal", 18900, "mensal"],
  ["Oficina Mecânica Torque", "23456789000101", "contato@torque.com.br", "portal", 18900, "mensal"],
  ["Clínica Sorriso Pleno", "34567890000112", "adm@sorrisopleno.com.br", "portal", 34900, "mensal"],
  ["Mercadinho Bom Preço", "45678901000123", "bompreco@email.com", "portal", 18900, "mensal"],
  ["Studio Fit Academia", "56789012000134", "studiofit@email.com", "portal", 249000, "anual"],
  ["Escritório Lima & Associados", "67890123000145", "lima@limaassociados.adv.br", "contabil", 59000, "mensal"],
  ["Construtora Alicerce", "78901234000156", "fin@alicerce.eng.br", "contabil", 89000, "mensal"],
  ["Ana Paula Souza", "12345678901", "anapaula@email.com", "minhas-financas", 1990, "mensal"],
  ["Carlos Henrique Dias", "23456789012", "carlos.dias@email.com", "minhas-financas", 1990, "mensal"],
  ["Juliana Martins", "34567890123", "ju.martins@email.com", "minhas-financas", 19900, "anual"],
  ["Roberto Almeida", "45678901234", "roberto.a@email.com", "minhas-financas", 1990, "mensal"],
  ["Fernanda Costa", "56789012345", "fe.costa@email.com", "minhas-financas", 1990, "mensal"],
];
const insC = db.prepare("INSERT INTO clientes (nome, documento, email, sistema_origem_id) VALUES (?, ?, ?, ?)");
const insA = db.prepare("INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, dia_vencimento, inicio) VALUES (?, ?, ?, ?, ?, ?, ?)");
clientes.forEach(([nome, doc, email, slug, valor, ciclo], i) => {
  const r = insC.run(nome, doc, email, sis[slug]);
  const plano = slug === "portal" ? (valor > 20000 ? "Profissional" : "Essencial") : slug === "contabil" ? "Contábil Empresa" : "Premium";
  const ini = i % 4 === 3 ? `${somarMeses(mesAtual(), -2)}-01` : inicio;
  insA.run(Number(r.lastInsertRowid), sis[slug], plano, valor, ciclo, [5, 10, 15, 20][i % 4], ini);
});

const insR = db.prepare("INSERT INTO despesas_recorrentes (sistema_id, categoria, descricao, fornecedor, valor_centavos, dia_vencimento, inicio) VALUES (?, ?, ?, ?, ?, ?, ?)");
insR.run(sis.portal, "Infraestrutura", "Servidor do Portal (VPS)", "Hostinger", 18000, 5, inicio);
insR.run(sis.contabil, "Infraestrutura", "Servidor de homologação Contábil", "DigitalOcean", 12000, 5, inicio);
insR.run(sis["minhas-financas"], "Infraestrutura", "Banco de dados gerenciado", "Supabase", 13500, 8, inicio);
insR.run(sis["minhas-financas"], "Licenças e software", "Apple Developer + Google Play", "Apple/Google", 5500, 12, inicio);
insR.run(null, "Licenças e software", "Google Workspace", "Google", 8400, 10, inicio);
insR.run(null, "Pessoal", "Pró-labore", null, 120000, 5, inicio);
insR.run(null, "Contabilidade", "Honorários contábeis", null, 45000, 10, inicio);
insR.run(sis.portal, "Bancárias", "Tarifas de boleto/Pix", "Asaas", 6000, 15, inicio);

const atual = mesAtual();
for (let i = -6; i <= 0; i++) {
  const c = somarMeses(atual, i);
  gerarFaturasDoMes(db, c);
  lancarDespesasDoMes(db, c);
}
// Meses passados: quase tudo pago. Deixa 2 faturas em atraso para o painel mostrar.
const d = hoje();
db.prepare("UPDATE faturas SET status='paga', pago_em=vencimento, forma_pagamento='pix' WHERE vencimento < ?").run(d);
db.prepare("UPDATE despesas SET status='paga', pago_em=vencimento WHERE vencimento < ?").run(d);
db.prepare(`UPDATE faturas SET status='pendente', pago_em=NULL, forma_pagamento=NULL
            WHERE id IN (SELECT id FROM faturas WHERE vencimento < ? ORDER BY vencimento DESC LIMIT 2)`).run(d);
// Uma fatura avulsa (implantação) e uma despesa avulsa
const cli = db.prepare("SELECT id FROM clientes WHERE documento = '78901234000156'").get() as { id: number };
db.prepare("INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento) VALUES (?, ?, ?, ?, ?, ?)")
  .run(cli.id, sis.contabil, "Implantação e migração de dados", somarMeses(atual, 1), 150000, `${somarMeses(atual, 1)}-15`);
db.prepare("INSERT INTO despesas (sistema_id, categoria, descricao, competencia, valor_centavos, vencimento) VALUES (?, ?, ?, ?, ?, ?)")
  .run(sis.portal, "Marketing", "Campanha Google Ads", somarMeses(atual, 1), 80000, `${somarMeses(atual, 1)}-20`);

console.log("Dados de demonstração criados.");
