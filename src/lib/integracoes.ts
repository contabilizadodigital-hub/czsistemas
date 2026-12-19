import crypto from "node:crypto";
import type { DB } from "./db.ts";
import { transacao } from "./db.ts";
import type { Sistema } from "./financeiro.ts";
import { paraCentavos } from "./util.ts";
import { normalizarDocumento } from "./formatos.ts";
import { aplicarEventoCz, ehEventoCz, semArquivos } from "./fechamento.ts";
import { receberArquivo } from "./arquivos-recebidos.ts";

/**
 * Integração Central <-> sistemas (Portal, Contábil, Minhas Finanças).
 * Contrato completo em docs/INTEGRACAO.md.
 *
 * Entrada:
 *  - PULL: a Central chama GET {api_url}/central/{clientes|assinaturas|faturas}
 *  - PUSH: o sistema chama POST /api/webhooks/{slug} assinado com HMAC-SHA256
 * Saída:
 *  - API /api/v1/* para a área do cliente e o admin do Portal consultarem a Central.
 */

type Obj = Record<string, unknown>;

const str = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v));

function valorCentavos(d: Obj): number {
  if (d.valor_centavos !== undefined && d.valor_centavos !== null) return Math.round(Number(d.valor_centavos));
  return paraCentavos(d.valor as string | number);
}

function exigir(d: Obj, ...campos: string[]) {
  for (const c of campos) {
    if (d[c] === undefined || d[c] === null || d[c] === "") throw new Error(`Campo obrigatório ausente: ${c}`);
  }
}

function idClienteLocal(db: DB, sistemaId: number, externoCliente: unknown): number {
  const r = db.prepare(`SELECT id FROM clientes WHERE sistema_origem_id = ? AND externo_id = ?`)
    .get(sistemaId, String(externoCliente)) as { id: number } | undefined;
  if (!r) throw new Error(`Cliente externo ${externoCliente} ainda não existe na Central (envie cliente.upsert antes)`);
  return r.id;
}

export function upsertCliente(db: DB, sistemaId: number, d: Obj): number {
  exigir(d, "id", "nome");
  db.prepare(`
    INSERT INTO clientes (nome, documento, email, telefone, sistema_origem_id, externo_id, ativo, regime)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (sistema_origem_id, externo_id) DO UPDATE SET
      nome = excluded.nome, documento = excluded.documento, email = excluded.email,
      telefone = COALESCE(excluded.telefone, clientes.telefone), ativo = excluded.ativo, regime = COALESCE(excluded.regime, clientes.regime)
  `).run(
    String(d.nome), (normalizarDocumento(str(d.documento)) || null), str(d.email), str(d.telefone),
    sistemaId, String(d.id), d.ativo === false || d.ativo === 0 ? 0 : 1,
    ["mei", "sn", "lp", "lr"].includes(String(d.regime ?? "").toLowerCase()) ? String(d.regime).toLowerCase() : null
  );
  return idClienteLocal(db, sistemaId, d.id);
}

export function upsertAssinatura(db: DB, sistemaId: number, d: Obj) {
  exigir(d, "id", "cliente_id", "plano", "inicio");
  const clienteId = idClienteLocal(db, sistemaId, d.cliente_id);
  const ciclo = ["mensal", "trimestral", "anual"].includes(String(d.ciclo)) ? String(d.ciclo) : "mensal";
  const status = ["ativa", "suspensa", "cancelada"].includes(String(d.status)) ? String(d.status) : "ativa";
  db.prepare(`
    INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, dia_vencimento, inicio, fim, status, externo_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (sistema_id, externo_id) DO UPDATE SET
      cliente_id = excluded.cliente_id, plano = excluded.plano, valor_centavos = excluded.valor_centavos,
      ciclo = excluded.ciclo, dia_vencimento = excluded.dia_vencimento, inicio = excluded.inicio,
      fim = excluded.fim, status = excluded.status
  `).run(
    clienteId, sistemaId, String(d.plano), valorCentavos(d), ciclo, Number(d.dia_vencimento ?? 10),
    String(d.inicio).slice(0, 10), str(d.fim)?.slice(0, 10) ?? null, status, String(d.id)
  );
}

export function upsertFatura(db: DB, sistemaId: number, d: Obj) {
  exigir(d, "id", "cliente_id", "vencimento");
  const clienteId = idClienteLocal(db, sistemaId, d.cliente_id);
  let assinaturaId: number | null = null;
  if (d.assinatura_id !== undefined && d.assinatura_id !== null) {
    const a = db.prepare(`SELECT id FROM assinaturas WHERE sistema_id = ? AND externo_id = ?`)
      .get(sistemaId, String(d.assinatura_id)) as { id: number } | undefined;
    assinaturaId = a?.id ?? null;
  }
  const venc = String(d.vencimento).slice(0, 10);
  const status = ["pendente", "paga", "cancelada"].includes(String(d.status)) ? String(d.status) : "pendente";
  const competencia = str(d.competencia)?.slice(0, 7) ?? venc.slice(0, 7);
  // Se a Central já gerou a fatura dessa assinatura/competência, vincula em vez de duplicar.
  if (assinaturaId) {
    db.prepare(`UPDATE faturas SET externo_id = ? WHERE assinatura_id = ? AND competencia = ? AND externo_id IS NULL`)
      .run(String(d.id), assinaturaId, competencia);
    // Já existe outra cobrança dessa assinatura no mês (ex.: cobrança extra): entra como avulsa.
    const outra = db.prepare(`SELECT 1 FROM faturas WHERE assinatura_id = ? AND competencia = ? AND externo_id IS NOT ?`)
      .get(assinaturaId, competencia, String(d.id));
    if (outra) assinaturaId = null;
  }
  db.prepare(`
    INSERT INTO faturas (cliente_id, sistema_id, assinatura_id, descricao, competencia, valor_centavos, vencimento,
                         status, pago_em, forma_pagamento, externo_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (sistema_id, externo_id) DO UPDATE SET
      descricao = excluded.descricao, valor_centavos = excluded.valor_centavos, vencimento = excluded.vencimento,
      status = excluded.status, pago_em = excluded.pago_em, forma_pagamento = excluded.forma_pagamento
  `).run(
    clienteId, sistemaId, assinaturaId, String(d.descricao ?? "Fatura"), competencia, valorCentavos(d), venc,
    status, str(d.pago_em)?.slice(0, 10) ?? null, str(d.forma_pagamento), String(d.id)
  );
}

export function upsertDespesa(db: DB, sistemaId: number, d: Obj) {
  exigir(d, "id", "descricao", "vencimento");
  const venc = String(d.vencimento).slice(0, 10);
  const status = ["a_pagar", "paga", "cancelada"].includes(String(d.status)) ? String(d.status) : "a_pagar";
  db.prepare(`
    INSERT INTO despesas (sistema_id, categoria, descricao, fornecedor, competencia, valor_centavos, vencimento, status, pago_em, externo_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (sistema_id, externo_id) DO UPDATE SET
      categoria = excluded.categoria, descricao = excluded.descricao, fornecedor = excluded.fornecedor,
      competencia = excluded.competencia, valor_centavos = excluded.valor_centavos, vencimento = excluded.vencimento,
      status = excluded.status, pago_em = excluded.pago_em
  `).run(
    sistemaId, String(d.categoria ?? "Outros"), String(d.descricao), str(d.fornecedor),
    str(d.competencia)?.slice(0, 7) ?? venc.slice(0, 7), valorCentavos(d), venc, status,
    str(d.pago_em)?.slice(0, 10) ?? null, String(d.id)
  );
}

export const EVENTOS = [
  "cliente.upsert", "assinatura.upsert", "assinatura.cancelada", "fatura.upsert", "fatura.paga",
  "despesa.upsert", "despesa.paga",
] as const;

/** Aplica um evento vindo de um sistema. Lança erro se o payload for inválido. */
export function aplicarEvento(db: DB, sistemaId: number, evento: string, dados: Obj) {
  switch (evento) {
    case "cliente.upsert":
      upsertCliente(db, sistemaId, dados); return;
    case "assinatura.upsert":
      upsertAssinatura(db, sistemaId, dados); return;
    case "assinatura.cancelada": {
      exigir(dados, "id");
      const r = db.prepare(`UPDATE assinaturas SET status='cancelada', fim = COALESCE(?, date('now')) WHERE sistema_id=? AND externo_id=?`)
        .run(str(dados.fim), sistemaId, String(dados.id));
      if (!r.changes) throw new Error(`Assinatura externa ${dados.id} não encontrada`);
      return;
    }
    case "fatura.upsert":
      upsertFatura(db, sistemaId, dados); return;
    case "fatura.paga": {
      exigir(dados, "id");
      const r = db.prepare(`UPDATE faturas SET status='paga', pago_em = COALESCE(?, date('now')), forma_pagamento = COALESCE(?, forma_pagamento)
                            WHERE sistema_id=? AND externo_id=?`)
        .run(str(dados.pago_em)?.slice(0, 10) ?? null, str(dados.forma_pagamento), sistemaId, String(dados.id));
      if (!r.changes) throw new Error(`Fatura externa ${dados.id} não encontrada`);
      return;
    }
    case "despesa.upsert":
      upsertDespesa(db, sistemaId, dados); return;
    case "despesa.paga": {
      exigir(dados, "id");
      const r = db.prepare(`UPDATE despesas SET status='paga', pago_em = COALESCE(?, date('now')) WHERE sistema_id=? AND externo_id=?`)
        .run(str(dados.pago_em)?.slice(0, 10) ?? null, sistemaId, String(dados.id));
      if (!r.changes) throw new Error(`Despesa externa ${dados.id} não encontrada`);
      return;
    }
    case "arquivo.recebido": {
      // arquivo que o cliente mandou pelo Portal (ou pelo WhatsApp, empurrado pelo ZapFlow): vai para Documentos › Arquivos recebidos
      const slug = (db.prepare(`SELECT slug FROM sistemas WHERE id = ?`).get(sistemaId) as { slug: string } | undefined)?.slug;
      if (slug !== "portal" && slug !== "zapflow") throw new Error("arquivo.recebido só é aceito do Portal ou do ZapFlow");
      exigir(dados, "nome", "base64");
      const r = receberArquivo(db, { origem: slug, externo_id: str(dados.id), nome: String(dados.nome), mime: String(dados.mime ?? ""),
        conteudo: Buffer.from(String(dados.base64), "base64"), telefone: str(dados.telefone), documento: str(dados.documento),
        legenda: str(dados.legenda), recebido_em: str(dados.recebido_em) }, new Date().toISOString().slice(0, 7));
      if (!r.ok) throw new Error(`Arquivo recusado: ${r.motivo}`);
      return;
    }
    default: {
      if (ehEventoCz(evento)) {
        const slug = (db.prepare(`SELECT slug FROM sistemas WHERE id = ?`).get(sistemaId) as { slug: string } | undefined)?.slug;
        if (slug !== "contabil") throw new Error(`Evento ${evento} só é aceito do sistema contábil (Cz)`);
        aplicarEventoCz(db, sistemaId, evento, dados, new Date().toISOString().slice(0, 10));
        return;
      }
      throw new Error(`Evento desconhecido: ${evento}`);
    }
  }
}

export function registrarEvento(
  db: DB, sistemaId: number | null, direcao: "entrada" | "saida" | "sync", tipo: string,
  status: "ok" | "erro" | "ignorado", mensagem: string | null, payload?: unknown
) {
  db.prepare(`INSERT INTO eventos_integracao (sistema_id, direcao, tipo, status, mensagem, payload) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(sistemaId, direcao, tipo, status, mensagem, payload === undefined ? null : JSON.stringify(payload).slice(0, 20000));
}

/* ---------------------------- Webhook ---------------------------- */

export function assinar(segredo: string, corpo: string): string {
  return "sha256=" + crypto.createHmac("sha256", segredo).update(corpo).digest("hex");
}

export function assinaturaValida(segredo: string, corpo: string, recebida: string | null): boolean {
  if (!recebida) return false;
  const esperada = Buffer.from(assinar(segredo, corpo));
  const veio = Buffer.from(recebida.trim());
  return esperada.length === veio.length && crypto.timingSafeEqual(esperada, veio);
}

export function processarWebhook(db: DB, sistema: Sistema, corpo: string, assinaturaHeader: string | null) {
  if (!sistema.webhook_secret) {
    registrarEvento(db, sistema.id, "entrada", "webhook", "erro", "Sistema sem segredo de webhook configurado");
    return { status: 409, erro: "Webhook não configurado para este sistema" };
  }
  if (!assinaturaValida(sistema.webhook_secret, corpo, assinaturaHeader)) {
    registrarEvento(db, sistema.id, "entrada", "webhook", "erro", "Assinatura HMAC inválida");
    return { status: 401, erro: "Assinatura inválida" };
  }
  let msg: { evento?: string; dados?: Obj; eventos?: { evento: string; dados: Obj }[] };
  try {
    msg = JSON.parse(corpo);
  } catch {
    registrarEvento(db, sistema.id, "entrada", "webhook", "erro", "JSON inválido");
    return { status: 400, erro: "JSON inválido" };
  }
  const lista = msg.eventos ?? (msg.evento ? [{ evento: msg.evento, dados: msg.dados ?? {} }] : []);
  if (!lista.length) return { status: 400, erro: "Nenhum evento no corpo" };
  const resultados = lista.map((e) => {
    try {
      transacao(db, () => aplicarEvento(db, sistema.id, e.evento, e.dados ?? {}));
      registrarEvento(db, sistema.id, "entrada", e.evento, "ok", null, semArquivos(e.dados));
      return { evento: e.evento, ok: true };
    } catch (err) {
      const m = (err as Error).message;
      registrarEvento(db, sistema.id, "entrada", e.evento, "erro", m, semArquivos(e.dados));
      return { evento: e.evento, ok: false, erro: m };
    }
  });
  const falhas = resultados.filter((r) => !r.ok).length;
  return { status: falhas === lista.length ? 422 : 200, resultados };
}

/* ------------------------------ Pull ------------------------------ */

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export async function buscarLista(sistema: Sistema, recurso: string, f: Fetcher, opcional = false): Promise<Obj[] | null> {
  // URL com {recurso} (ex.: site PHP: .../central.php?recurso={recurso}) ou base + /central/{recurso}
  const url = sistema.api_url!.includes("{recurso}")
    ? sistema.api_url!.replace("{recurso}", recurso)
    : `${sistema.api_url!.replace(/\/+$/, "")}/central/${recurso}`;
  const res = await f(url, {
    headers: { Authorization: `Bearer ${sistema.api_token ?? ""}`, Accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (opcional && res.status === 404) return null;
  if (!res.ok) throw new Error(`GET /central/${recurso} respondeu ${res.status}`);
  const json = (await res.json()) as { data?: Obj[] } | Obj[];
  const data = Array.isArray(json) ? json : json.data;
  if (!Array.isArray(data)) throw new Error(`/central/${recurso}: resposta sem lista "data"`);
  return data;
}

/** Puxa clientes, assinaturas, faturas e despesas do sistema e grava na Central. */
export async function sincronizar(db: DB, sistema: Sistema, f: Fetcher = fetch) {
  if (!sistema.api_url) throw new Error("Configure a URL da API do sistema antes de sincronizar");
  const contagem: Record<string, { ok: number; erro: number }> = {};
  const erros: string[] = [];
  // despesas é opcional: sistemas que não têm contas a pagar podem responder 404
  const etapas: [string, (d: Obj) => void, boolean][] = [
    ["clientes", (d) => upsertCliente(db, sistema.id, d), false],
    ["assinaturas", (d) => upsertAssinatura(db, sistema.id, d), false],
    ["faturas", (d) => upsertFatura(db, sistema.id, d), false],
    ["despesas", (d) => upsertDespesa(db, sistema.id, d), true],
  ];
  // Cz: andamento do fechamento (obrigação pronta/entregue, guias, etapas). Opcional: 404 = ignorado
  if (sistema.slug === "contabil") etapas.push(["andamento", (d) => {
    if (typeof d.evento !== "string" || !ehEventoCz(d.evento)) throw new Error("item sem evento do Cz");
    const ev = d.evento;
    transacao(db, () => aplicarEvento(db, sistema.id, ev, (d.dados ?? {}) as Obj));
  }, true]);
  try {
    for (const [recurso, aplicar, opcional] of etapas) {
      const itens = await buscarLista(sistema, recurso, f, opcional);
      if (!itens) continue;
      contagem[recurso] = { ok: 0, erro: 0 };
      transacao(db, () => {
        for (const item of itens) {
          try {
            aplicar(item);
            contagem[recurso].ok++;
          } catch (e) {
            contagem[recurso].erro++;
            if (erros.length < 20) erros.push(`${recurso} ${item.id ?? item.evento ?? "?"}: ${(e as Error).message}`);
          }
        }
      });
    }
  } catch (e) {
    registrarEvento(db, sistema.id, "sync", "sincronizacao", "erro", (e as Error).message);
    throw e;
  }
  db.prepare(`UPDATE sistemas SET ultima_sync = datetime('now') WHERE id = ?`).run(sistema.id);
  const resumo = Object.entries(contagem).map(([k, v]) => `${k}: ${v.ok}${v.erro ? ` (${v.erro} erro)` : ""}`).join(", ");
  registrarEvento(db, sistema.id, "sync", "sincronizacao", erros.length ? "erro" : "ok", resumo, erros.length ? erros : undefined);
  return { contagem, erros };
}

export function novoSegredo(): string {
  return crypto.randomBytes(24).toString("base64url");
}
