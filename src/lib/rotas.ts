/**
 * Rotas com formulário (envio de arquivos): conferência de origem e redirecionamento pelo endereço que o navegador usou.
 * No pacote, o servidor escuta em 127.0.0.1 e o navegador abre "localhost": o req.url traz o endereço interno,
 * então a comparação é com o cabeçalho Host (o que o navegador pediu), não com o req.url.
 */
const hostDoPedido = (req: Request) => req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;

/** Sem Origin (navegadores antigos) passa; com Origin, o host tem de ser o mesmo do pedido. */
export function mesmaOrigem(req: Request): boolean {
  const origem = req.headers.get("origin");
  if (!origem) return true;
  try { return new URL(origem).host === hostDoPedido(req); } catch { return false; }
}

/** URL absoluta para redirecionar dentro da própria Central, no endereço que o navegador usou. */
export function urlLocal(req: Request, caminho: string): URL {
  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  return new URL(caminho, `${proto}://${hostDoPedido(req)}`);
}
