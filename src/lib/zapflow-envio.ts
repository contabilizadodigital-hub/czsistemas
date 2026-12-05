import type { DB } from "./db.ts";
import { sistemaZapflow } from "./fechados.ts";
import type { Fetcher } from "./integracoes.ts";

export type PedidoEnvio = { telefone: string | null; documento?: string | null; texto: string; chave: string; arquivo?: { nome: string; pdf: Buffer } | null };
export type ResultadoEnvio = { ok: true } | { ok: false; erro: string };

/**
 * Envia UMA mensagem pelo ZapFlow (POST /central/enviar) ou, com arquivo, UM PDF com a mensagem como legenda
 * (POST /central/enviar-arquivo). Só é chamado depois do "Enviar" na janela de confirmação.
 * Sem ZapFlow conectado, não envia nada. O texto não vai para nenhum log.
 */
export async function enviarPeloZapflow(db: DB, p: PedidoEnvio, f: Fetcher = fetch): Promise<ResultadoEnvio> {
  const sis = sistemaZapflow(db);
  if (!sis) return { ok: false, erro: "ZapFlow não conectado: configure a URL e o token em Integrações." };
  const texto = p.texto.trim();
  const arq = p.arquivo ?? null;
  if (!texto && !arq) return { ok: false, erro: "Mensagem vazia." };
  const limite = arq ? 1024 : 4096;
  if (texto.length > limite) return { ok: false, erro: `Mensagem longa demais${arq ? " para ir junto com o arquivo" : ""} (máximo de ${limite} caracteres).` };
  if (arq && arq.pdf.length > 5 * 1024 * 1024) return { ok: false, erro: "Arquivo grande demais para enviar (máximo de 5 MB)." };
  const recurso = arq ? "enviar-arquivo" : "enviar";
  const url = sis.api_url!.includes("{recurso}")
    ? sis.api_url!.replace("{recurso}", recurso)
    : `${sis.api_url!.replace(/\/+$/, "")}/central/${recurso}`;
  const corpo: Record<string, unknown> = { telefone: p.telefone ?? "", documento: p.documento ?? "", texto, chave: p.chave.slice(0, 80) };
  if (arq) corpo.arquivo = { nome: arq.nome, tipo: "application/pdf", base64: arq.pdf.toString("base64") };
  let res: Response;
  try {
    res = await f(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${sis.api_token ?? ""}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(arq ? 60000 : 20000),
    });
  } catch {
    return { ok: false, erro: "O ZapFlow não respondeu. Confira se ele está aberto." };
  }
  if (res.ok) return { ok: true };
  if (res.status === 404) return { ok: false, erro: arq
    ? "Esta versão do ZapFlow não envia arquivos pela Central. Atualize o ZapFlow. Nada foi enviado."
    : "Esta versão do ZapFlow não envia mensagens pela Central. Atualize o ZapFlow." };
  if (res.status === 401 || res.status === 403) return { ok: false, erro: "O ZapFlow recusou o token. Confira em Integrações." };
  const j = (await res.json().catch(() => ({}))) as { error?: string };
  return { ok: false, erro: j.error ? String(j.error).slice(0, 200) : `O ZapFlow respondeu ${res.status}.` };
}
