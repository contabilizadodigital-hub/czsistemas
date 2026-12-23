import type { DatabaseSync } from "node:sqlite";
import { naArea, naAreaOuGeral } from "./financeiro.ts";
import { notasBaixas, nomeTrimestre } from "./nps.ts";
import { dataBR, nomeMes, somarMeses, valorMensal, plural } from "./util.ts";
import { normalizarDocumento } from "./formatos.ts";
import { chaveTelefone } from "./whatsapp/contatos.ts";

/**
 * Clientes em risco: junta sinais que costumam vir antes de um cliente ir embora (atraso, documentos que não chegam,
 * silêncio no WhatsApp, plano reduzido ou cancelado) e ordena por pontos. Só leitura e sugestão: a Central não
 * envia nada nem muda nada; você decide falar com o cliente e registra a conversa ou marca "tudo certo".
 */

type DB = DatabaseSync;

export const SCHEMA_RISCO = `
CREATE TABLE IF NOT EXISTS risco_acompanhamentos (
  id INTEGER PRIMARY KEY,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('conversa','ok')),
  observacao TEXT,
  ate TEXT,
  usuario_nome TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_risco_cliente ON risco_acompanhamentos(cliente_id);
`;

export function prepararRisco(db: DB) {
  db.exec(SCHEMA_RISCO);
}

export type Sinal = { tipo: "pagamento" | "documentos" | "conversa" | "plano" | "satisfacao"; pontos: number; texto: string };
export type Atividade = { id: number; cliente_id: number | null; documento: string | null; telefone: string | null; ultima_recebida_em: string | null; ultima_enviada_em: string | null; sem_resposta: number };
export type ClienteRisco = {
  id: number; nome: string; documento: string | null; telefone: string | null; mensal: number;
  pontos: number; nivel: "alto" | "medio" | "baixo"; sinais: Sinal[];
  ultimaConversa: { em: string; observacao: string | null } | null;
  tudoCertoAte: string | null;
};

/** Última mensagem de cada lado e quantas suas ficaram sem resposta, por conversa. null = o WhatsApp nunca foi usado aqui. */
export function atividadeDoWhatsApp(db: DB): Atividade[] | null {
  const rs = db.prepare(`SELECT c.id, c.cliente_id, c.documento, c.telefone,
      MAX(CASE WHEN m.de = 'contato' THEN m.em END) AS ultima_recebida_em, MAX(CASE WHEN m.de = 'escritorio' THEN m.em END) AS ultima_enviada_em,
      SUM(m.de = 'escritorio' AND m.em > COALESCE((SELECT MAX(x.em) FROM wa_mensagens x WHERE x.contato_id = c.id AND x.de = 'contato'), '')) AS sem_resposta
    FROM wa_contatos c JOIN wa_mensagens m ON m.contato_id = c.id AND m.situacao <> 'falhou' WHERE c.tipo <> 'ignorado' GROUP BY c.id`).all() as Atividade[];
  return rs.length ? rs : null;
}

const dias = (de: string, ate: string) => Math.floor((Date.parse(ate.slice(0, 10)) - Date.parse(de.slice(0, 10))) / 86400000);

/** Conversa mais recente do cliente: ligada a ele, pelo CPF/CNPJ ou pelo telefone (com ou sem o 9). */
function conversaDe(ativ: Atividade[], c: { id: number; documento: string | null; telefone: string | null }) {
  const doc = normalizarDocumento(c.documento), tel = chaveTelefone(c.telefone);
  const suas = ativ.filter((x) => x.cliente_id ? x.cliente_id === c.id : (doc.length >= 11 && x.documento === doc) || (tel !== null && chaveTelefone(x.telefone) === tel));
  return suas.sort((a, b) => (b.ultima_recebida_em ?? "").localeCompare(a.ultima_recebida_em ?? ""))[0] ?? null;
}

export function avaliarRisco(db: DB, hojeISO: string, atividade: Atividade[] | null): ClienteRisco[] {
  const mes = hojeISO.slice(0, 7);
  const seisMeses = `${somarMeses(mes, -6)}-01`;
  const clientes = db.prepare(`SELECT c.id, c.nome, c.documento, c.telefone
    FROM clientes c WHERE c.ativo = 1 AND ${naAreaOuGeral("escritorio", "c.sistema_origem_id")} ORDER BY c.nome`).all() as
    { id: number; nome: string; documento: string | null; telefone: string | null }[];

  const q = {
    ass: db.prepare(`SELECT id, plano, valor_centavos, ciclo, status, fim FROM assinaturas WHERE cliente_id = ? AND ${naArea("escritorio")}`),
    atraso: db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(valor_centavos), 0) AS v, MIN(vencimento) AS desde FROM faturas
      WHERE cliente_id = ? AND status = 'pendente' AND vencimento < ? AND ${naArea("escritorio")}`),
    hist: db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN (status = 'paga' AND substr(pago_em, 1, 10) > vencimento) OR (status = 'pendente' AND vencimento < ?) THEN 1 ELSE 0 END) AS atrasadas
      FROM faturas WHERE cliente_id = ? AND vencimento >= ? AND vencimento < ? AND status != 'cancelada' AND ${naArea("escritorio")}`),
    cobrancas: db.prepare(`SELECT COUNT(*) AS n FROM cobranca_contatos k JOIN faturas f ON f.id = k.fatura_id WHERE f.cliente_id = ? AND f.status = 'pendente'`),
    docs: db.prepare(`SELECT COUNT(*) AS n, MIN(mes) AS desde FROM documentos_itens WHERE cliente_id = ? AND status = 'pendente' AND mes < ?`),
    valores: db.prepare(`SELECT competencia, valor_centavos FROM faturas WHERE assinatura_id = ? AND status != 'cancelada' AND competencia >= ? ORDER BY competencia`),
    acomp: db.prepare(`SELECT tipo, observacao, ate, criado_em FROM risco_acompanhamentos WHERE cliente_id = ? ORDER BY id DESC`),
  };

  const baixas = notasBaixas(db, hojeISO);
  const out: ClienteRisco[] = [];
  for (const c of clientes) {
    const sinais: Sinal[] = [];
    const ass = q.ass.all(c.id) as { id: number; plano: string; valor_centavos: number; ciclo: string; status: string; fim: string | null }[];
    const ativas = ass.filter((a) => a.status === "ativa");
    const mensal = ativas.reduce((t, a) => t + valorMensal(a), 0);
    if (!ass.length) continue; // sem honorário aqui: fora da análise

    // pagamento
    const at = q.atraso.get(c.id, hojeISO) as { n: number; v: number; desde: string | null };
    if (at.n && at.desde) {
      const d = dias(at.desde, hojeISO);
      sinais.push({ tipo: "pagamento", pontos: d > 30 ? 35 : 20, texto: `${plural(at.n, "fatura")} em atraso há ${plural(d, "dia")}` });
    }
    const h = q.hist.get(hojeISO, c.id, seisMeses, hojeISO) as { total: number; atrasadas: number | null };
    const atrasadas = h.atrasadas ?? 0;
    if (atrasadas >= 2) sinais.push({ tipo: "pagamento", pontos: Math.min(25, 15 + (atrasadas - 2) * 5), texto: `pagou com atraso ${atrasadas} de ${h.total} faturas nos últimos 6 meses` });
    const cob = (q.cobrancas.get(c.id) as { n: number }).n;
    if (cob >= 2) sinais.push({ tipo: "pagamento", pontos: 10, texto: `cobrado ${cob} vezes sem pagar` });

    // documentos
    const dc = q.docs.get(c.id, mes) as { n: number; desde: string | null };
    if (dc.n) sinais.push({ tipo: "documentos", pontos: dc.n >= 3 || (dc.desde && dc.desde < somarMeses(mes, -1)) ? 20 : 10, texto: `${plural(dc.n, "documento")} que não ${dc.n === 1 ? "chegou" : "chegaram"} (pedido desde ${nomeMes(dc.desde!)})` });

    // plano
    for (const a of ass) {
      if (a.status === "cancelada" && a.fim && dias(a.fim, hojeISO) <= 90) sinais.push({ tipo: "plano", pontos: 25, texto: `cancelou ${a.plano} em ${dataBR(a.fim)}` });
      if (a.status === "suspensa") sinais.push({ tipo: "plano", pontos: 20, texto: `${a.plano} está suspensa` });
      if (a.status === "ativa") {
        const v = q.valores.all(a.id, somarMeses(mes, -6)) as { competencia: string; valor_centavos: number }[];
        for (let i = 1; i < v.length; i++) {
          if (v[i].valor_centavos < v[i - 1].valor_centavos) {
            sinais.push({ tipo: "plano", pontos: 15, texto: `${a.plano} baixou de ${(v[i - 1].valor_centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} para ${(v[i].valor_centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} em ${nomeMes(v[i].competencia)}` });
            break;
          }
        }
      }
    }
    if (!ativas.length && !sinais.some((s) => s.tipo === "plano")) continue; // ex-cliente antigo

    // conversa no WhatsApp
    if (atividade) {
      const a = conversaDe(atividade, c);
      if (a?.ultima_recebida_em) {
        const d = dias(a.ultima_recebida_em, hojeISO);
        if (d > 60) sinais.push({ tipo: "conversa", pontos: d > 120 ? 20 : 15, texto: `não escreve no WhatsApp há ${d} dias` });
      }
      if (a && a.sem_resposta >= 3) sinais.push({ tipo: "conversa", pontos: 10, texto: `${a.sem_resposta} mensagens suas sem resposta` });
    }

    // satisfação (NPS): nota de 0 a 6 na pesquisa mais recente
    const nb = baixas.get(c.id);
    if (nb) sinais.push({ tipo: "satisfacao", pontos: nb.nota <= 4 ? 25 : 15, texto: `deu nota ${nb.nota} na pesquisa de satisfação (${nomeTrimestre(nb.trimestre)})${nb.comentario ? `: “${nb.comentario.slice(0, 80)}”` : ""}` });

    const pontos = sinais.reduce((t, s) => t + s.pontos, 0);
    const acomp = q.acomp.all(c.id) as { tipo: string; observacao: string | null; ate: string | null; criado_em: string }[];
    const conv = acomp.find((x) => x.tipo === "conversa");
    const ok = acomp.find((x) => x.tipo === "ok");
    out.push({
      id: c.id, nome: c.nome, documento: c.documento, telefone: c.telefone, mensal, pontos,
      nivel: pontos >= 40 ? "alto" : pontos >= 20 ? "medio" : "baixo",
      sinais: sinais.sort((x, y) => y.pontos - x.pontos),
      ultimaConversa: conv ? { em: conv.criado_em, observacao: conv.observacao } : null,
      tudoCertoAte: ok?.ate && ok.ate >= hojeISO.slice(0, 10) ? ok.ate : null,
    });
  }
  return out.sort((a, b) => b.pontos - a.pontos || b.mensal - a.mensal);
}

export function registrarConversa(db: DB, clienteId: number, observacao: string | null, usuario: string | null) {
  db.prepare(`INSERT INTO risco_acompanhamentos (cliente_id, tipo, observacao, usuario_nome) VALUES (?, 'conversa', ?, ?)`).run(clienteId, observacao, usuario);
}

/** "Tudo certo": tira o cliente da lista até a data (os sinais continuam aparecendo na aba "Todos"). */
export function marcarTudoCerto(db: DB, clienteId: number, ate: string, observacao: string | null, usuario: string | null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ate)) throw new Error("Data inválida.");
  db.prepare(`INSERT INTO risco_acompanhamentos (cliente_id, tipo, observacao, ate, usuario_nome) VALUES (?, 'ok', ?, ?, ?)`).run(clienteId, observacao, ate, usuario);
}

export function voltarParaLista(db: DB, clienteId: number) {
  db.prepare(`DELETE FROM risco_acompanhamentos WHERE cliente_id = ? AND tipo = 'ok'`).run(clienteId);
}

export function historicoConversas(db: DB, clienteId: number) {
  return db.prepare(`SELECT tipo, observacao, ate, usuario_nome, criado_em FROM risco_acompanhamentos WHERE cliente_id = ? ORDER BY id DESC LIMIT 10`).all(clienteId) as
    { tipo: string; observacao: string | null; ate: string | null; usuario_nome: string | null; criado_em: string }[];
}

export const MODELO_CONTATO = "Olá, {nome}! Tudo bem? Passando para saber como estão as coisas por aí e se está tudo certo com a contabilidade. Se tiver qualquer dúvida ou algo que eu possa melhorar no atendimento, é só me falar. Um abraço!";

export function mensagemContato(c: Pick<ClienteRisco, "nome" | "documento">): string {
  const doc = normalizarDocumento(c.documento);
  return MODELO_CONTATO.replaceAll("{nome}", doc.length === 11 ? c.nome.split(" ")[0] : c.nome);
}
