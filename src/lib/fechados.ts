import type { DatabaseSync } from "node:sqlite";
import { transacao } from "./db.ts";
import { sugeridosPara } from "./obrigacoes.ts";
import { iniciarOnboarding } from "./vendas.ts";
import { avisoDocumento, normalizarDocumento } from "./formatos.ts";
import { contatoDoLead, indiceClientes, leadDoContato, telefoneTela, virouCliente, type Contato } from "./whatsapp/contatos.ts";

/**
 * Fechados: quem está na etapa "Fechado" do funil do WhatsApp e ainda não é cliente do escritório.
 * Nada é cadastrado sozinho: a pessoa confere os dados, escolhe plano e valor e clica em "Cadastrar".
 * A tabela leads_zapflow guarda quem foi cadastrado por aqui ou marcado "Não cadastrar" ("wa:<id do contato>").
 */

type DB = DatabaseSync;

export type LeadFechado = {
  id: string; contato: number; nome: string; telefone: string | null; email: string | null; documento: string | null;
  cidade: string | null; observacao: string | null; valor_centavos: number; proposta: string | null; fechado_em: string | null;
};

/** Contatos em "Fechado" que não são clientes: nem ligados a um, nem com o mesmo CPF/CNPJ ou telefone. */
export function buscarFechados(db: DB): { leads: LeadFechado[]; ocultos: number } {
  const ix = indiceClientes(db);
  const tratados = new Map((db.prepare(`SELECT contato_id, situacao FROM leads_zapflow`).all() as { contato_id: string; situacao: string }[]).map((r) => [r.contato_id, r.situacao]));
  const porDoc = db.prepare(`SELECT 1 FROM clientes WHERE documento = ? AND ativo = 1`);
  const leads: LeadFechado[] = [];
  let ocultos = 0;
  for (const c of db.prepare(`SELECT * FROM wa_contatos WHERE etapa = 'fechado' AND tipo <> 'ignorado' ORDER BY COALESCE(fechado_em, ultima_em, criado_em) DESC`).all() as Contato[]) {
    const id = leadDoContato(c.id), t = tratados.get(id);
    if (t === "ignorado") { ocultos++; continue; }
    if (t || c.tipo === "cliente" || c.cliente_id || ix.doTelefone(c.telefone).length || (c.documento && porDoc.get(c.documento))) continue;
    const p = db.prepare(`SELECT plano, valor_centavos FROM propostas WHERE lead_zapflow = ? AND status <> 'cancelada' ORDER BY id DESC LIMIT 1`).get(id) as { plano: string; valor_centavos: number } | undefined;
    leads.push({
      id, contato: c.id, nome: c.nome ?? telefoneTela(c.telefone), telefone: c.telefone ? telefoneTela(c.telefone) : null, email: c.email, documento: c.documento,
      cidade: c.cidade, observacao: c.anotacoes, valor_centavos: p?.valor_centavos || c.valor_centavos, proposta: p?.plano ?? c.interesse, fechado_em: c.fechado_em,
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
    if (db.prepare(`SELECT 1 FROM leads_zapflow WHERE contato_id = ?`).get(d.contatoId)) throw new Error("Este contato já foi cadastrado ou ignorado.");
    const conversa = contatoDoLead(d.contatoId);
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
    if (conversa) virouCliente(db, conversa, clienteId);
    return { clienteId, novoCliente: !existente };
  });
}

export function ignorarFechado(db: DB, contatoId: string, usuario: string | null) {
  db.prepare(`INSERT OR IGNORE INTO leads_zapflow (contato_id, situacao, usuario_nome) VALUES (?, 'ignorado', ?)`).run(contatoId, usuario);
}

export function voltarIgnorados(db: DB): number {
  return Number(db.prepare(`DELETE FROM leads_zapflow WHERE situacao = 'ignorado'`).run().changes);
}
