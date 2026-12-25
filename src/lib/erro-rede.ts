/**
 * Explica em português por que uma conexão não aconteceu. Quando o endereço tem mais de um IP, o Node devolve um
 * AggregateError com a mensagem vazia: a causa está em `code` ou dentro de `errors`. O código vai junto, para o suporte.
 */
type ErroNode = { message?: string; code?: unknown; cause?: unknown; errors?: unknown };

function codigos(e: unknown, nivel = 0): string[] {
  if (!e || typeof e !== "object" || nivel > 3) return [];
  const x = e as ErroNode;
  return [...(Array.isArray(x.errors) ? x.errors : []).flatMap((i) => codigos(i, nivel + 1)), ...codigos(x.cause, nivel + 1), ...(typeof x.code === "string" ? [x.code] : [])];
}

/** `servidor`: como chamar na frase, com artigo ("o servidor do Inter"). */
export function causaDaRede(e: unknown, servidor: string): string {
  const cs = codigos(e), msg = String((e as ErroNode)?.message ?? "").trim();
  const tem = (r: RegExp) => cs.find((c) => r.test(c));
  // ordem: a causa mais útil primeiro (com vários IPs, cada um pode falhar de um jeito)
  const regras: [RegExp, string][] = [
    [/^(ENOTFOUND|EAI_)/, `não encontrei ${servidor}. Confira a internet deste computador`],
    [/^(ETIMEDOUT|ESOCKETTIMEDOUT|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT)$/, `${servidor} não respondeu. Confira a internet e tente de novo em alguns minutos`],
    [/^ECONNREFUSED$/, `${servidor} recusou a conexão. Pode estar fora do ar: tente de novo em alguns minutos`],
    [/^ENETUNREACH$/, `sem caminho até ${servidor}. Confira a internet deste computador`],
    [/^(ECONNRESET|EPIPE)$/, `${servidor} fechou a conexão antes de responder. Tente de novo; se repetir, confira se o certificado é deste ambiente`],
    [/^(CERT_|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO|ERR_TLS_CERT)/, `não consegui confirmar a identidade de ${servidor.replace(/^o /, "")}. Confira a data do computador e se o antivírus inspeciona conexões seguras`],
    [/^(EPROTO|ERR_SSL_|ERR_OSSL_)/, `a conexão segura com ${servidor} não foi aceita. Confira se o certificado e a chave são deste ambiente e estão válidos`],
  ];
  for (const [r, frase] of regras) { const c = tem(r); if (c) return `${frase} (${c}).`; }
  return msg || `${servidor} não respondeu${cs[0] ? ` (${cs[0]})` : ""}.`;
}

/** true quando nem houve conexão: o servidor com certeza não recebeu o pedido. Na dúvida, false. */
export function pedidoNaoSaiu(e: unknown): boolean {
  const cs = codigos(e).filter((c) => c !== "ERR_UNHANDLED_ERROR");
  return cs.length > 0 && cs.every((c) => /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)$/.test(c));
}
