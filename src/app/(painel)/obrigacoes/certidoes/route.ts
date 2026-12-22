import { NextResponse } from "next/server";
import { mesmaOrigem, urlLocal } from "@/lib/rotas";
import { usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { receberCertidao, type ResultadoEnvioCertidao } from "@/lib/certidoes";
import { auditar, pode } from "@/lib/usuarios";
import { hoje, plural } from "@/lib/util";

export const dynamic = "force-dynamic";

const MAX_ARQUIVOS = 20;
const MAX_TOTAL = 9 * 1024 * 1024;

/**
 * Envio das certidões / relatório de situação fiscal em PDF (Obrigações › Vencimentos). Só lê e guarda para conferir:
 * nada entra em Vencimentos sem a pessoa clicar em "Salvar em Vencimentos".
 */
export async function POST(req: Request) {
  const u = await usuarioAtual();
  if (!u || !pode(u, "obrigacoes.editar")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  if (!mesmaOrigem(req)) return NextResponse.json({ erro: "Origem não permitida" }, { status: 403 });
  const f = await req.formData();
  const volta = (msg: string) => NextResponse.redirect(urlLocal(req, `/obrigacoes?aba=vencimentos&tipo=certidao&msg=${encodeURIComponent(msg)}`), 303);
  const arquivos = f.getAll("arquivos").filter((a): a is File => a instanceof File && a.size > 0);
  if (!arquivos.length) return volta("Erro: escolha um ou mais PDFs de certidões.");
  if (arquivos.length > MAX_ARQUIVOS) return volta(`Erro: envie no máximo ${MAX_ARQUIVOS} certidões por vez.`);
  if (arquivos.reduce((s, a) => s + a.size, 0) > MAX_TOTAL) return volta("Erro: arquivos grandes demais juntos (máximo de 9 MB por envio). Envie em partes.");
  const db = getDb();
  const res: ResultadoEnvioCertidao[] = [];
  for (const a of arquivos) res.push(await receberCertidao(db, { nome: a.name, pdf: Buffer.from(await a.arrayBuffer()) }, u.nome, hoje()));
  const ok = res.filter((r) => r.ok).length;
  auditar(db, "certidoes_enviadas", { usuarioId: u.id, email: u.email, detalhe: `${ok} de ${plural(res.length, "certidão lida")}` });
  const falhas = res.filter((r) => !r.ok).map((r) => `${r.nome}: ${r.motivo}`);
  return volta(`${plural(ok, "certidão lida")} para conferir.${falhas.length ? ` Erro em ${falhas.length}: ${falhas.join("; ")}` : ""}`.slice(0, 900));
}
