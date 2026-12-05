import type { DatabaseSync } from "node:sqlite";
import { transacao } from "./db.ts";
import { brl, somarMeses } from "./util.ts";

type DB = DatabaseSync;

/**
 * Vendas sem sair da Central. Tudo no clique:
 * - serviços avulsos: tabela de preços → orçamento → (sua aprovação) fatura avulsa;
 * - onboarding: checklist do cliente novo, visível na ficha até terminar;
 * - oportunidades: geradas dos dados que a Central já tem, com o motivo e a mensagem pronta.
 */

/* ------------------------------------------------------------------ serviços avulsos */

export type ServicoPreco = { id: number; nome: string; valor_centavos: number; ativo: number };

export function tabelaDePrecos(db: DB, soAtivos = true): ServicoPreco[] {
  return db.prepare(`SELECT id, nome, valor_centavos, ativo FROM servicos_precos ${soAtivos ? "WHERE ativo = 1" : ""} ORDER BY nome`).all() as unknown as ServicoPreco[];
}

export function salvarServico(db: DB, d: { id?: number | null; nome: string; valor_centavos: number }) {
  const nome = d.nome.trim().slice(0, 80);
  if (!nome) throw new Error("Informe o nome do serviço.");
  if (!(d.valor_centavos > 0)) throw new Error("Informe o preço.");
  if (d.id) db.prepare(`UPDATE servicos_precos SET nome = ?, valor_centavos = ? WHERE id = ?`).run(nome, d.valor_centavos, d.id);
  else db.prepare(`INSERT INTO servicos_precos (nome, valor_centavos) VALUES (?, ?)`).run(nome, d.valor_centavos);
}

/** Tirar da tabela não apaga: o serviço sai da lista, os orçamentos antigos continuam com o nome. */
export function desativarServico(db: DB, id: number) {
  db.prepare(`UPDATE servicos_precos SET ativo = 0 WHERE id = ?`).run(id);
}

export type Orcamento = {
  id: number; cliente_id: number; cliente: string; telefone: string | null; servico_id: number | null; descricao: string; valor_centavos: number;
  origem: "central" | "zapflow" | "portal"; status: "aberto" | "aprovado" | "recusado"; fatura_id: number | null;
  observacao: string | null; criado_em: string; criado_por: string | null; decidido_em: string | null;
};

export function criarOrcamento(db: DB, d: { cliente_id: number; servico_id?: number | null; descricao?: string; valor_centavos?: number; origem?: Orcamento["origem"]; observacao?: string | null }, quem: string | null): number {
  const s = d.servico_id ? (db.prepare(`SELECT nome, valor_centavos FROM servicos_precos WHERE id = ?`).get(d.servico_id) as { nome: string; valor_centavos: number } | undefined) : undefined;
  const descricao = (d.descricao?.trim() || s?.nome || "").slice(0, 120);
  const valor = d.valor_centavos && d.valor_centavos > 0 ? d.valor_centavos : s?.valor_centavos ?? 0;
  if (!descricao) throw new Error("Escolha o serviço ou escreva a descrição.");
  if (!(valor > 0)) throw new Error("Informe o valor.");
  if (!db.prepare(`SELECT 1 FROM clientes WHERE id = ?`).get(d.cliente_id)) throw new Error("Escolha o cliente.");
  return Number(db.prepare(`INSERT INTO orcamentos (cliente_id, servico_id, descricao, valor_centavos, origem, observacao, criado_por) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(d.cliente_id, d.servico_id ?? null, descricao, valor, d.origem ?? "central", d.observacao?.trim().slice(0, 300) || null, quem).lastInsertRowid);
}

export function listaOrcamentos(db: DB, status?: Orcamento["status"]): Orcamento[] {
  return db.prepare(`SELECT o.*, c.nome AS cliente, c.telefone FROM orcamentos o JOIN clientes c ON c.id = o.cliente_id
    ${status ? "WHERE o.status = ?" : ""} ORDER BY o.status = 'aberto' DESC, o.id DESC LIMIT 200`).all(...(status ? [status] : [])) as unknown as Orcamento[];
}

/** Aprovar = criar a fatura avulsa (no sistema do escritório escolhido ou no primeiro). A nota sai pelo fluxo normal do Faturamento. */
export function aprovarOrcamento(db: DB, id: number, vencimento: string, quem: string | null, sistemaId?: number | null): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento)) throw new Error("Informe o vencimento.");
  return transacao(db, () => {
    const o = db.prepare(`SELECT * FROM orcamentos WHERE id = ?`).get(id) as { cliente_id: number; descricao: string; valor_centavos: number; status: string } | undefined;
    if (!o) throw new Error("Orçamento não encontrado.");
    if (o.status !== "aberto") throw new Error("Este orçamento já foi decidido.");
    const sis = sistemaId ?? (db.prepare(`SELECT id FROM sistemas WHERE area = 'escritorio' ORDER BY id LIMIT 1`).get() as { id: number }).id;
    const fid = Number(db.prepare(`INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(o.cliente_id, sis, o.descricao, vencimento.slice(0, 7), o.valor_centavos, vencimento).lastInsertRowid);
    db.prepare(`UPDATE orcamentos SET status = 'aprovado', fatura_id = ?, decidido_por = ?, decidido_em = datetime('now') WHERE id = ?`).run(fid, quem, id);
    return fid;
  });
}

export function recusarOrcamento(db: DB, id: number, quem: string | null) {
  const r = db.prepare(`UPDATE orcamentos SET status = 'recusado', decidido_por = ?, decidido_em = datetime('now') WHERE id = ? AND status = 'aberto'`).run(quem, id);
  if (!r.changes) throw new Error("Este orçamento já foi decidido.");
}

export function mensagemOrcamento(o: Pick<Orcamento, "cliente" | "descricao" | "valor_centavos">): string {
  return `Olá, ${o.cliente.split(" ")[0]}! Segue o orçamento do serviço "${o.descricao}": ${brl(o.valor_centavos)}. Se estiver de acordo, é só me responder "aprovado" que eu já preparo a cobrança.`;
}

/* ------------------------------------------------------------------ onboarding */

export const ITENS_ONBOARDING = [
  "Procurações (e-CAC, prefeitura, SEFAZ)",
  "Certificado digital",
  "Acesso ao Portal",
  "Documentos iniciais",
  "Reunião de boas-vindas",
] as const;

/** Cria o checklist do cliente (não duplica). */
export function iniciarOnboarding(db: DB, clienteId: number) {
  const ins = db.prepare(`INSERT OR IGNORE INTO onboarding_itens (cliente_id, item, ordem) VALUES (?, ?, ?)`);
  ITENS_ONBOARDING.forEach((item, i) => ins.run(clienteId, item, i));
}

export type ItemOnboarding = { id: number; item: string; feito_em: string | null; feito_por: string | null };

export function onboardingDoCliente(db: DB, clienteId: number): { itens: ItemOnboarding[]; feitos: number; concluido: boolean } {
  const itens = db.prepare(`SELECT id, item, feito_em, feito_por FROM onboarding_itens WHERE cliente_id = ? ORDER BY ordem, id`).all(clienteId) as unknown as ItemOnboarding[];
  const feitos = itens.filter((i) => i.feito_em).length;
  return { itens, feitos, concluido: itens.length > 0 && feitos === itens.length };
}

export function marcarOnboarding(db: DB, itemId: number, feito: boolean, quem: string | null) {
  db.prepare(`UPDATE onboarding_itens SET feito_em = ${feito ? "datetime('now')" : "NULL"}, feito_por = ? WHERE id = ?`).run(feito ? quem : null, itemId);
}

/** Clientes com onboarding em andamento (para o Painel). */
export function onboardingsAbertos(db: DB): { cliente_id: number; nome: string; feitos: number; total: number; desde: string }[] {
  return db.prepare(`SELECT o.cliente_id, c.nome, SUM(o.feito_em IS NOT NULL) AS feitos, COUNT(*) AS total, MIN(o.criado_em) AS desde
    FROM onboarding_itens o JOIN clientes c ON c.id = o.cliente_id GROUP BY o.cliente_id HAVING feitos < total ORDER BY desde`).all() as
    { cliente_id: number; nome: string; feitos: number; total: number; desde: string }[];
}

/* ------------------------------------------------------------------ oportunidades */

export type Oportunidade = {
  chave: string; tipo: "minhas-financas" | "portal" | "irpf"; cliente_id: number; cliente: string; telefone: string | null;
  motivo: string; mensagem: string; valor_centavos: number | null; servico_id: number | null;
};

export const TIPOS_OPORTUNIDADE: Record<Oportunidade["tipo"], string> = {
  "minhas-financas": "Oferecer o Minhas Finanças",
  portal: "Oferecer o Portal",
  irpf: "Declaração de IR dos sócios",
};

/**
 * Regras (só com dados que a Central tem):
 * - cliente com honorário ativo e sem assinatura do Minhas Finanças / do Portal → oferecer;
 * - de fevereiro a maio (época da declaração de IR), cada cliente ativo → oferecer a declaração dos sócios.
 * As que dependem do faturamento do cliente (MEI perto do limite, faturamento crescendo, primeiro funcionário,
 * Reforma Tributária) precisam dos dados do Sistema Contábil e ficam para quando essa ligação existir.
 */
export function oportunidades(db: DB, hojeISO: string): Oportunidade[] {
  const ativos = db.prepare(`
    SELECT c.id, c.nome, c.telefone,
      SUM(s.slug = 'minhas-financas') AS mf, SUM(s.slug = 'portal') AS portal
    FROM clientes c JOIN assinaturas a ON a.cliente_id = c.id AND a.status = 'ativa' JOIN sistemas s ON s.id = a.sistema_id
    WHERE c.ativo = 1 GROUP BY c.id ORDER BY c.nome`).all() as { id: number; nome: string; telefone: string | null; mf: number; portal: number }[];
  const temSistema = (slug: string) => Boolean(db.prepare(`SELECT 1 FROM sistemas WHERE slug = ? AND status = 'producao'`).get(slug));
  const irpf = db.prepare(`SELECT id, valor_centavos FROM servicos_precos WHERE ativo = 1 AND (lower(nome) LIKE '%irpf%' OR lower(nome) LIKE '%imposto de renda%' OR lower(nome) LIKE '%declaração de ir%') ORDER BY id LIMIT 1`).get() as
    { id: number; valor_centavos: number } | undefined;
  const mes = Number(hojeISO.slice(5, 7));
  const primeiro = (n: string) => n.split(" ")[0];
  const out: Oportunidade[] = [];
  for (const c of ativos) {
    if (!c.mf && temSistema("minhas-financas")) out.push({
      chave: `minhas-financas:${c.id}`, tipo: "minhas-financas", cliente_id: c.id, cliente: c.nome, telefone: c.telefone, valor_centavos: null, servico_id: null,
      motivo: "tem honorário ativo e ainda não usa o Minhas Finanças",
      mensagem: `Olá, ${primeiro(c.nome)}! Você conhece o Minhas Finanças? É o app que organiza as finanças pessoais dos sócios, separado da empresa. Posso liberar para você testar?`,
    });
    if (!c.portal && temSistema("portal")) out.push({
      chave: `portal:${c.id}`, tipo: "portal", cliente_id: c.id, cliente: c.nome, telefone: c.telefone, valor_centavos: null, servico_id: null,
      motivo: "tem honorário ativo e ainda não usa o Portal",
      mensagem: `Olá, ${primeiro(c.nome)}! No Portal você vê guias, documentos e o andamento do mês num lugar só, a qualquer hora. Quer que eu libere o seu acesso?`,
    });
    if (mes >= 2 && mes <= 5) out.push({
      chave: `irpf:${hojeISO.slice(0, 4)}:${c.id}`, tipo: "irpf", cliente_id: c.id, cliente: c.nome, telefone: c.telefone,
      valor_centavos: irpf?.valor_centavos ?? null, servico_id: irpf?.id ?? null,
      motivo: "época da declaração de IR",
      mensagem: `Olá, ${primeiro(c.nome)}! Já está na época da declaração de Imposto de Renda. Quer que a gente faça a sua e a dos sócios? Me manda "quero" que eu passo a lista de documentos.`,
    });
  }
  const dispensadas = new Set((db.prepare(`SELECT chave FROM oportunidades_dispensas WHERE ate > ?`).all(hojeISO) as { chave: string }[]).map((r) => r.chave));
  return out.filter((o) => !dispensadas.has(o.chave));
}

export function dispensarOportunidade(db: DB, chave: string, meses: number, hojeISO: string, quem: string | null) {
  const m = Math.min(24, Math.max(1, Math.round(meses)));
  const ate = `${somarMeses(hojeISO.slice(0, 7), m)}${hojeISO.slice(7, 10)}`;
  db.prepare(`INSERT INTO oportunidades_dispensas (chave, ate, criado_por) VALUES (?, ?, ?)`).run(chave.slice(0, 80), ate, quem);
  return ate;
}
