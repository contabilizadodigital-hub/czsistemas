import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { NOME_CICLO, propostaPublica } from "@/lib/propostas";
import { brl, dataBR, hoje } from "@/lib/util";
import { aceitarPropostaPublicaAcao, recusarPropostaPublicaAcao } from "./acoes";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Proposta", robots: { index: false, follow: false } };

type P = Promise<{ token: string }>;
type SP = Promise<{ erro?: string; ok?: string; recusou?: string }>;

/** Página pública da proposta: o interessado lê e clica em "Aceito". Não mostra nada além da proposta. */
export default async function PaginaProposta({ params, searchParams }: { params: P; searchParams: SP }) {
  const { token } = await params;
  const sp = await searchParams;
  const p = propostaPublica(getDb(), token, hoje());

  return (
    <div className="login">
      <div className="card" style={{ maxWidth: 520 }}>
        {!p ? (
          <><h1>Proposta não encontrada</h1><p className="muted">Confira o link ou fale com o escritório.</p></>
        ) : (
          <>
            <div className="marca">{p.escritorio}</div>
            <h1 style={{ marginBottom: 4 }}>Proposta para {p.nome}</h1>
            <p className="muted" style={{ marginTop: 0 }}>Válida até {dataBR(p.valida_ate)}</p>
            {sp.erro && <div className="aviso erro">{sp.erro}</div>}
            <div style={{ margin: "12px 0" }}>
              <div style={{ fontSize: 13 }} className="muted">{p.plano}</div>
              <div style={{ fontSize: 28, fontWeight: 800, color: "var(--text)" }}>{brl(p.valor_centavos)} <span style={{ fontSize: 14, fontWeight: 500 }} className="muted">{NOME_CICLO[p.ciclo]}</span></div>
              <div className="muted" style={{ fontSize: 13 }}>Vencimento todo dia {p.dia_vencimento}</div>
            </div>
            {p.escopo && <><h3 style={{ margin: "12px 0 4px" }}>O que está incluído</h3><p style={{ whiteSpace: "pre-wrap", marginTop: 0 }}>{p.escopo}</p></>}

            {p.situacao === "aberta" && (
              <>
                <form action={aceitarPropostaPublicaAcao}>
                  <input type="hidden" name="token" value={token} />
                  <label className="campo">Seu nome completo<input name="nome" required minLength={3} maxLength={120} autoComplete="name" /></label>
                  <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14 }}><input type="checkbox" name="concordo" value="sim" required style={{ width: "auto" }} /> Li e concordo com a proposta.</label>
                  <button type="submit">Aceito a proposta</button>
                </form>
                <form action={recusarPropostaPublicaAcao} style={{ marginTop: 8 }}>
                  <input type="hidden" name="token" value={token} />
                  <button type="submit" className="sec" style={{ width: "100%" }}>Não tenho interesse</button>
                </form>
                <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>Depois do aceite, o escritório envia o contrato para assinatura eletrônica.</p>
              </>
            )}
            {p.situacao === "aceita" && <div className="aviso">{sp.ok ? "Obrigado! Proposta aceita." : `Proposta aceita${p.aceita_em ? ` em ${dataBR(p.aceita_em)}` : ""}.`} O escritório vai enviar o contrato para assinatura.</div>}
            {p.situacao === "vencida" && <div className="aviso erro">Esta proposta venceu. Fale com o escritório para receber uma nova.</div>}
            {p.situacao === "encerrada" && <div className="aviso">{sp.recusou ? "Tudo bem, registramos sua resposta. Obrigado!" : "Esta proposta foi encerrada."}</div>}
          </>
        )}
      </div>
    </div>
  );
}
