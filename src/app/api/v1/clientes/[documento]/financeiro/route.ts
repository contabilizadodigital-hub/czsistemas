import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { hoje } from "@/lib/util";
import { naArea, naAreaOuGeral } from "@/lib/financeiro";
import { negarSeInvalido } from "../../../_auth";
import { normalizarDocumento } from "@/lib/formatos";

export const dynamic = "force-dynamic";

/** Área do cliente: assinaturas e faturas de um cliente pelo CPF/CNPJ (ou externo_id do Portal via ?por=externo). */
export async function GET(req: Request, { params }: { params: Promise<{ documento: string }> }) {
  const negado = await negarSeInvalido();
  if (negado) return negado;
  const { documento } = await params;
  const url = new URL(req.url);
  const db = getDb();
  const clientes = (url.searchParams.get("por") === "externo"
    ? db.prepare(`SELECT c.* FROM clientes c JOIN sistemas s ON s.id = c.sistema_origem_id WHERE s.slug = ? AND c.externo_id = ?`)
        .all(url.searchParams.get("sistema") ?? "portal", documento)
    : db.prepare(`SELECT * FROM clientes WHERE documento = ? AND ${naAreaOuGeral("escritorio", "sistema_origem_id")}`).all(normalizarDocumento(documento))) as Record<string, any>[];
  if (!clientes.length) return NextResponse.json({ erro: "Cliente não encontrado" }, { status: 404 });
  const ids = clientes.map((c) => c.id);
  const ph = ids.map(() => "?").join(",");
  const d = hoje();
  const assinaturas = db.prepare(`
    SELECT a.id, s.slug AS sistema, s.nome AS sistema_nome, a.plano, a.valor_centavos, a.ciclo, a.dia_vencimento, a.inicio, a.fim, a.status
    FROM assinaturas a JOIN sistemas s ON s.id = a.sistema_id WHERE s.area = 'escritorio' AND a.cliente_id IN (${ph}) ORDER BY a.status, a.inicio`).all(...ids);
  const faturas = (db.prepare(`
    SELECT f.id, s.slug AS sistema, f.descricao, f.competencia, f.valor_centavos, f.vencimento, f.status, f.pago_em, f.forma_pagamento, f.externo_id
    FROM faturas f JOIN sistemas s ON s.id = f.sistema_id
    WHERE s.area = 'escritorio' AND f.cliente_id IN (${ph}) AND f.status != 'cancelada' ORDER BY f.vencimento DESC LIMIT 60`).all(...ids) as Record<string, any>[])
    .map((f): Record<string, any> => ({ ...f, atrasada: f.status === "pendente" && f.vencimento < d }));
  return NextResponse.json({
    cliente: { id: clientes[0].id, nome: clientes[0].nome, documento: clientes[0].documento, email: clientes[0].email },
    assinaturas,
    faturas,
    em_aberto_centavos: faturas.filter((f) => f.status === "pendente").reduce((t, f) => t + f.valor_centavos, 0),
    em_atraso_centavos: faturas.filter((f) => f.atrasada).reduce((t, f) => t + f.valor_centavos, 0),
  });
}
