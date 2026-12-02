import Link from "next/link";
import { encerrarSessao, exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

async function sair() {
  "use server";
  await encerrarSessao();
  redirect("/login");
}

export default async function Painel({ children }: { children: React.ReactNode }) {
  await exigirLogin();
  const sistemas = getDb().prepare(`SELECT nome, cor, app_url FROM sistemas WHERE app_url IS NOT NULL AND app_url != '' ORDER BY id`)
    .all() as { nome: string; cor: string; app_url: string }[];
  return (
    <div className="app">
      <nav className="side">
        <div className="brand">Central do Escritório<small>CZ Sistemas</small></div>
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
        {sistemas.length > 0 && <div className="grupo">Abrir sistemas</div>}
        {sistemas.map((s) => (
          <a key={s.app_url} href={s.app_url} target="_blank" rel="noopener noreferrer">
            <span className="dot" style={{ background: s.cor }} />{s.nome.split(" (")[0]} ↗
          </a>
        ))}
        <form action={sair}><button type="submit">Sair</button></form>
      </nav>
      <main>{children}</main>
    </div>
  );
}
