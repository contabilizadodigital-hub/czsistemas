import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import { atualizacaoPreparada, cancelarAtualizacao, noPacote, prepararAtualizacao, versaoAtual } from "@/lib/atualizacao";
import { pastaDados } from "@/lib/backup";
import { getDb } from "@/lib/db";
import { auditar, pode } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

const MAX = 300 * 1024 * 1024;

/**
 * Atualizar a Central (Configurações › Diagnóstico). Pelo formulário (sem server action: o pacote tem ~70 MB).
 * Só prepara: confere o zip, faz o backup criptografado e extrai em dados\atualizacao\. A troca é feita ao abrir de novo.
 */
export async function POST(req: Request) {
  const volta = (msg: string) => NextResponse.redirect(new URL(`/configuracoes?msg=${encodeURIComponent(msg)}#diagnostico`, req.url), 303);
  const u = await usuarioAtual();
  if (!u || !pode(u, "integracoes")) return NextResponse.json({ erro: "Sem permissão" }, { status: 403 });
  const origem = req.headers.get("origin");
  if (origem && new URL(origem).host !== new URL(req.url).host) return NextResponse.json({ erro: "Origem não permitida" }, { status: 403 });
  if (!noPacote()) return volta("Erro: a atualização pela tela só funciona na Central instalada pelo pacote para Windows.");
  const db = getDb();
  const { base } = pastaDados();
  const f = await req.formData();
  if (f.get("acao") === "cancelar") {
    const p = atualizacaoPreparada(base);
    cancelarAtualizacao(base);
    if (p) auditar(db, "atualizacao", { usuarioId: u.id, email: u.email, detalhe: `atualização para ${p.para} cancelada` });
    return volta("Atualização cancelada. Nada foi mudado.");
  }
  const arq = f.get("arquivo");
  if (!(arq instanceof File) || arq.size === 0) return volta("Erro: escolha o arquivo Atualizacao-Central-do-Escritorio.zip.");
  if (arq.size > MAX) return volta("Erro: arquivo grande demais para ser o pacote de atualização.");
  try {
    const p = prepararAtualizacao(db, Buffer.from(await arq.arrayBuffer()), { base, atual: versaoAtual().versao });
    auditar(db, "atualizacao", { usuarioId: u.id, email: u.email, detalhe: `atualização ${p.de} → ${p.para} preparada (backup ${p.backup})` });
    return volta(`Atualização para a versão ${p.para} preparada e backup feito. Feche a janela da Central e abra de novo para aplicar.`);
  } catch (e) {
    return volta(`Erro: ${(e as Error).message}`);
  }
}
