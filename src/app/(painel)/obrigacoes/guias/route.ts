import { NextResponse } from "next/server";
import { mesmaOrigem, urlLocal } from "@/lib/rotas";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { receberGuia, type ResultadoEnvioGuia } from "@/lib/guias";
import { auditar, pode } from "@/lib/usuarios";
import { hoje, plural } from "@/lib/util";

export const dynamic = "force-dynamic";

const MAX_ARQUIVOS = 20;
const MAX_TOTAL = 9 * 1024 * 1024;

/**
 * Envio das guias em PDF (Obrigações › Guias ou ficha do cliente). Só lê e guarda para conferir:
 * nada é confirmado, enviado ou publicado aqui.
 */
export async function POST(req: Request) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "obrigacoes.editar")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  if (!mesmaOrigem(req)) return NextResponse.json({ erro: "Origem não permitida" }, { status: 403 });
  const f = await req.formData();
  const volta = (msg: string) => {
    const v = String(f.get("voltar") ?? "");
    const base = v.startsWith("/obrigacoes") || v.startsWith("/clientes/") ? v : "/obrigacoes?aba=guias";
    return NextResponse.redirect(urlLocal(req, `${base}${base.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}`), 303);
  };
  const arquivos = f.getAll("arquivos").filter((a): a is File => a instanceof File && a.size > 0);
  if (!arquivos.length) return volta("Erro: escolha um ou mais PDFs de guias.");
  if (arquivos.length > MAX_ARQUIVOS) return volta(`Erro: envie no máximo ${MAX_ARQUIVOS} guias por vez.`);
  if (arquivos.reduce((s, a) => s + a.size, 0) > MAX_TOTAL) return volta("Erro: arquivos grandes demais juntos (máximo de 9 MB por envio). Envie em partes.");
  const db = getDb();
  const cliente = Number(f.get("cliente_id") ?? 0) || null;
  if (cliente && !db.prepare(`SELECT 1 FROM clientes WHERE id = ?`).get(cliente)) return volta("Erro: cliente não encontrado.");
  const res: ResultadoEnvioGuia[] = [];
  for (const a of arquivos) res.push(await receberGuia(db, { nome: a.name, pdf: Buffer.from(await a.arrayBuffer()) }, u.nome, hoje(), cliente));
  const ok = res.filter((r) => r.ok).length;
  auditar(db, "guias_enviadas", { usuarioId: u.id, email: u.email, detalhe: `${ok} de ${plural(res.length, "guia lida")}${cliente ? ` · cliente ${cliente}` : ""}` });
  const falhas = res.filter((r) => !r.ok).map((r) => `${r.nome}: ${r.motivo}`);
  const msg = `${plural(ok, "guia lida")} para conferir.${falhas.length ? ` Erro em ${falhas.length}: ${falhas.join("; ")}` : ""}`;
  return volta(msg.slice(0, 900));
}
