import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { resumoDoMes } from "@/lib/financeiro";
import { mesAtual } from "@/lib/util";
import { negarSeInvalido } from "../_auth";

export const dynamic = "force-dynamic";

/** Admin do Portal: indicadores do mês. Valores em centavos. */
export async function GET(req: Request) {
  const negado = await negarSeInvalido();
  if (negado) return negado;
  const comp = new URL(req.url).searchParams.get("competencia") || mesAtual();
  if (!/^\d{4}-\d{2}$/.test(comp)) return NextResponse.json({ erro: "competencia deve ser AAAA-MM" }, { status: 400 });
  const r = resumoDoMes(getDb(), comp);
  return NextResponse.json({
    competencia: comp,
    mrr_centavos: r.mrr, clientes_ativos: r.clientesAtivos,
    faturado_centavos: r.faturado, recebido_centavos: r.recebido, a_receber_centavos: r.aReceber,
    atrasado_total_centavos: r.atrasadoTotal, faturas_atrasadas: r.faturasAtrasadas,
    despesas_centavos: r.despesasTotal, resultado_centavos: r.resultado,
    sistemas: r.sistemas.map((s) => ({ slug: s.slug, nome: s.nome, status: s.status, mrr_centavos: s.mrr, assinaturas: s.assinaturas })),
  });
}
