import Link from "next/link";
import { encerrarSessao, exigirLogin } from "@/lib/auth";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

async function sair() {
  "use server";
  await encerrarSessao();
  redirect("/login");
}

export default async function Painel({ children }: { children: React.ReactNode }) {
  await exigirLogin();
  return (
    <div className="app">
      <nav className="side">
        <div className="brand">Central CZ<small>Gestão dos sistemas</small></div>
        <Link href="/">Visão geral</Link>
        <div className="grupo">Financeiro</div>
        <Link href="/faturamento">Faturamento</Link>
        <Link href="/despesas">Despesas</Link>
        <Link href="/projecao">Projeção</Link>
        <div className="grupo">Cadastros</div>
        <Link href="/clientes">Clientes e assinaturas</Link>
        <Link href="/sistemas">Sistemas</Link>
        <div className="grupo">Conexões</div>
        <Link href="/integracoes">Integrações</Link>
        <form action={sair}><button type="submit">Sair</button></form>
      </nav>
      <main>{children}</main>
    </div>
  );
}
