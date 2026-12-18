import type { DatabaseSync } from "node:sqlite";
import { transacao } from "./db.ts";
import type { Sistema } from "./financeiro.ts";
import { buscarLista, type Fetcher } from "./integracoes.ts";
import { sugeridosPara } from "./obrigacoes.ts";
import { iniciarOnboarding } from "./vendas.ts";
import { avisoDocumento, normalizarDocumento } from "./formatos.ts";

/**
 * Leads fechados no funil do ZapFlow -> clientes do escritório.
 * A Central só lista o que está na etapa "Fechado" do ZapFlow. Nada é cadastrado sozinho:
 * a pessoa confere os dados, escolhe plano e valor e clica em "Cadastrar".
 */

type DB = DatabaseSync;

export type LeadFechado = {
  id: string; nome: string; telefone: string | null; email: string | null; documento: string | null;
  cidade: string | null; observacao: string | null; valor_centavos: number; proposta: string | null; fechado_em: string | null;
  /** cliente da Central com o mesmo CPF/CNPJ (a assinatura vai para ele, sem criar outro) */
  existente: { id: number; nome: string } | null;
};

const str = (v: unknown) => (v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim());
const soDigitos = (v: string | null) => (v ? v.replace(/\D/g, "") || null : null);

export function sistemaZapflow(db: DB): Sistema | null {
  const s = db.prepare(`SELECT * FROM sistemas WHERE slug = 'zapflow'`).get() as Sistema | undefined;
  return s?.api_url && s.api_token ? s : null;
}

/** Busca no ZapFlow os leads em "Fechado" que ainda não foram cadastrados nem ignorados aqui. */
export async function buscarFechados(db: DB, f: Fetcher = fetch): Promise<{ leads: LeadFechado[]; ocultos: number }> {
  const sis = sistemaZapflow(db);
  if (!sis) throw new Error("ZapFlow não conectado: configure a URL e o token em Integrações.");
  const lista = await buscarLista(sis, "fechados", f, true);
  if (lista === null) throw new Error("Esta versão do ZapFlow não tem a lista de fechados. Atualize o ZapFlow.");
  const tratados = new Set((db.prepare(`SELECT contato_id FROM leads_zapflow`).all() as { contato_id: string }[]).map((r) => r.contato_id));
  const porDoc = db.prepare(`SELECT id, nome FROM clientes WHERE documento = ? ORDER BY ativo DESC, id LIMIT 1`);
  const leads: LeadFechado[] = [];
  let ocultos = 0;
  for (const l of lista) {
    const id = str(l.id);
    if (!id) continue;
    if (tratados.has(id)) { ocultos++; continue; }
    const doc = normalizarDocumento(str(l.documento));
    leads.push({
      id, nome: str(l.nome) ?? "Sem nome", telefone: str(l.telefone), email: str(l.email), documento: doc,
      cidade: str(l.cidade), observacao: str(l.observacao), valor_centavos: Math.max(0, Math.round(Number(l.valor_centavos) || 0)),
      proposta: str(l.proposta), fechado_em: str(l.fechado_em),
      existente: doc ? ((porDoc.get(doc) as { id: number; nome: string } | undefined) ?? null) : null,
    });
  }
  return { leads, ocultos };
}

export type DadosCadastro = {
  contatoId: string; nome: string; documento: string | null; email: string | null; telefone: string | null; regime: string | null;
  sistemaId: number; plano: string; valorCentavos: number; ciclo: "mensal" | "trimestral" | "anual"; diaVencimento: number; inicio: string;
  marcarObrigacoes: boolean; usuario: string | null;
};

/** Cria o cliente (ou usa o que já tem o mesmo CPF/CNPJ) e a assinatura. Só roda no clique. */
export function cadastrarFechado(db: DB, d: DadosCadastro): { clienteId: number; novoCliente: boolean } {
  if (!d.nome.trim()) throw new Error("Informe o nome.");
  if (!(d.valorCentavos > 0)) throw new Error("Informe o valor do honorário.");
  const avisoDoc = avisoDocumento(d.documento);
  if (avisoDoc) throw new Error(avisoDoc);
  const sis = db.prepare(`SELECT id FROM sistemas WHERE id = ? AND area = 'escritorio'`).get(d.sistemaId);
  if (!sis) throw new Error("Escolha um sistema do escritório.");
  return transacao(db, () => {
    if (db.prepare(`SELECT 1 FROM leads_zapflow WHERE contato_id = ?`).get(d.contatoId)) throw new Error("Este lead já foi cadastrado ou ignorado.");
    const doc = normalizarDocumento(d.documento);
    const existente = doc ? (db.prepare(`SELECT id FROM clientes WHERE documento = ? ORDER BY ativo DESC, id LIMIT 1`).get(doc) as { id: number } | undefined) : undefined;
    let clienteId: number;
    if (existente) {
      clienteId = existente.id;
      db.prepare(`UPDATE clientes SET ativo = 1, telefone = COALESCE(telefone, ?), email = COALESCE(email, ?), regime = COALESCE(?, regime) WHERE id = ?`)
        .run(d.telefone, d.email, d.regime, clienteId);
    } else {
      clienteId = Number(db.prepare(`INSERT INTO clientes (nome, documento, email, telefone, regime, sistema_origem_id) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(d.nome.trim(), doc, d.email, d.telefone, d.regime, d.sistemaId).lastInsertRowid);
      iniciarOnboarding(db, clienteId); // checklist de boas-vindas aparece na ficha
    }
    db.prepare(`INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, dia_vencimento, inicio) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(clienteId, d.sistemaId, d.plano.trim() || "Honorários contábeis", d.valorCentavos, d.ciclo, Math.min(28, Math.max(1, d.diaVencimento)), d.inicio);
    if (d.marcarObrigacoes && d.regime) {
      // acrescenta as do regime sem tirar as que o cliente já tinha (sem transação própria: já estamos numa)
      const ins = db.prepare(`INSERT OR IGNORE INTO obrigacoes_cliente (cliente_id, tipo_id) VALUES (?, ?)`);
      for (const t of sugeridosPara(db, d.regime)) ins.run(clienteId, t);
    }
    db.prepare(`INSERT INTO leads_zapflow (contato_id, situacao, cliente_id, usuario_nome) VALUES (?, 'cadastrado', ?, ?)`).run(d.contatoId, clienteId, d.usuario);
    return { clienteId, novoCliente: !existente };
  });
}

export function ignorarFechado(db: DB, contatoId: string, usuario: string | null) {
  db.prepare(`INSERT OR IGNORE INTO leads_zapflow (contato_id, situacao, usuario_nome) VALUES (?, 'ignorado', ?)`).run(contatoId, usuario);
}

export function voltarIgnorados(db: DB): number {
  return Number(db.prepare(`DELETE FROM leads_zapflow WHERE situacao = 'ignorado'`).run().changes);
}
