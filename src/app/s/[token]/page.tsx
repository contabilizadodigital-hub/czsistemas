import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { PERGUNTA, pesquisaPublica } from "@/lib/nps";
import { responderAcao } from "./acoes";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pesquisa de satisfação", robots: { index: false, follow: false } };

type P = Promise<{ token: string }>;
type SP = Promise<{ erro?: string; ok?: string }>;

/** Pesquisa de satisfação: uma pergunta, uma nota de 0 a 10 e um comentário opcional. */
export default async function PaginaPesquisa({ params, searchParams }: { params: P; searchParams: SP }) {
  const { token } = await params;
  const sp = await searchParams;
  const p = pesquisaPublica(getDb(), token);
  return (
    <div className="login">
      <div className="card" style={{ maxWidth: 520 }}>
        {!p ? (
          <><h1>Pesquisa não encontrada</h1><p className="muted">Confira o link.</p></>
        ) : p.respondida ? (
          <><div className="marca">{p.escritorio}</div><h1>Obrigado!</h1><p className="muted">{sp.ok ? "Sua resposta foi registrada." : "Esta pesquisa já foi respondida."}</p></>
        ) : (
          <>
            <div className="marca">{p.escritorio}</div>
            <h1 style={{ fontSize: 22 }}>{PERGUNTA}</h1>
            {sp.erro && <div className="aviso erro">{sp.erro}</div>}
            <form action={responderAcao}>
              <input type="hidden" name="token" value={token} />
              <label className="campo">Quer contar o motivo? (opcional)<textarea name="comentario" rows={3} maxLength={1000} /></label>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(11, 1fr)", gap: 4 }}>
                {Array.from({ length: 11 }, (_, n) => (
                  <button key={n} type="submit" name="nota" value={n} aria-label={`Nota ${n}`} style={{ padding: "12px 0", borderRadius: 8 }}
                    className="sec">{n}</button>
                ))}
              </div>
              <div className="linha muted" style={{ justifyContent: "space-between", fontSize: 12 }}><span>nada provável</span><span>muito provável</span></div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
