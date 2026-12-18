import { NextResponse, type NextRequest } from "next/server";

/** Repassa o caminho da página para os componentes de servidor (usado em exigirLogin). */
export function middleware(req: NextRequest) {
  const h = new Headers(req.headers);
  h.set("x-central-pathname", req.nextUrl.pathname);
  return NextResponse.next({ request: { headers: h } });
}

// o envio do pacote de atualização (~70 MB) não passa pelo middleware (limite de 10 MB); a rota confere o login sozinha
export const config = { matcher: ["/((?!_next/|api/|favicon|configuracoes/atualizacao$).*)"] };
