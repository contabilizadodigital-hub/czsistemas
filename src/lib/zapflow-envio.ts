import type { DB } from "./db.ts";
import { sistemaZapflow } from "./fechados.ts";
import type { Fetcher } from "./integracoes.ts";

export type PedidoEnvio = { telefone: string | null; documento?: string | null; texto: string; chave: string };
export type ResultadoEnvio = { ok: true } | { ok: false; erro: string };

/**
 * Envia UMA mensagem pelo ZapFlow (POST /central/enviar). Só é chamado depois do "Enviar" na janela de confirmação.
 * Sem ZapFlow conectado, não envia nada. O texto não vai para nenhum log.
 */
export async function enviarPeloZapflow(db: DB, p: PedidoEnvio, f: Fetcher = fetch): Promise<ResultadoEnvio> {
  const sis = sistemaZapflow(db);
  if (!sis) return { ok: false, erro: "ZapFlow não conectado: configure a URL e o token em Integrações." };
  const texto = p.texto.trim();
  if (!texto) return { ok: false, erro: "Mensagem vazia." };
  if (texto.length > 4096) return { ok: false, erro: "Mensagem longa demais (máximo de 4096 caracteres)." };
  const url = sis.api_url!.includes("{recurso}")
    ? sis.api_url!.replace("{recurso}", "enviar")
    : `${sis.api_url!.replace(/\/+$/, "")}/central/enviar`;
  let res: Response;
  try {
    res = await f(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${sis.api_token ?? ""}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ telefone: p.telefone ?? "", documento: p.documento ?? "", texto, chave: p.chave.slice(0, 80) }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    return { ok: false, erro: "O ZapFlow não respondeu. Confira se ele está aberto." };
  }
  if (res.ok) return { ok: true };
  if (res.status === 404) return { ok: false, erro: "Esta versão do ZapFlow não envia mensagens pela Central. Atualize o ZapFlow." };
  if (res.status === 401 || res.status === 403) return { ok: false, erro: "O ZapFlow recusou o token. Confira em Integrações." };
  const j = (await res.json().catch(() => ({}))) as { error?: string };
  return { ok: false, erro: j.error ? String(j.error).slice(0, 200) : `O ZapFlow respondeu ${res.status}.` };
}
