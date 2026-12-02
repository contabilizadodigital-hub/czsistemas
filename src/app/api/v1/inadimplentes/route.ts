import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { hoje } from "@/lib/util";
import { naArea, naAreaOuGeral } from "@/lib/financeiro";
import { negarSeInvalido } from "../_auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const negado = await negarSeInvalido();
  if (negado) return negado;
  const rows = getDb().prepare(`
    SELECT c.id, c.nome, c.documento, c.email, c.externo_id, s.slug AS sistema_origem,
           COUNT(f.id) AS faturas, SUM(f.valor_centavos) AS valor_centavos, MIN(f.vencimento) AS vencimento_mais_antigo
    FROM faturas f JOIN clientes c ON c.id = f.cliente_id LEFT JOIN sistemas s ON s.id = c.sistema_origem_id
    WHERE f.status = 'pendente' AND f.vencimento < ? AND ${naArea("escritorio", "f.sistema_id")}
    GROUP BY c.id ORDER BY vencimento_mais_antigo`).all(hoje());
  return NextResponse.json({ data: rows });
}
