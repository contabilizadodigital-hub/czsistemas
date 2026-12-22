import Link from "next/link";
import { Aviso } from "@/components/ui";
import { Atualizar, EscolherEtapa } from "@/components/whatsapp";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { pode } from "@/lib/usuarios";
import { brl, plural } from "@/lib/util";
import { ETAPAS, vendasEmAndamento, type Etapa } from "@/lib/whatsapp/contatos";
import { etapaAcao } from "../../acoes-whatsapp";

/** WhatsApp › Vendas em andamento: os contatos novos por etapa. Você muda a etapa; enviar a proposta e cadastrar cliente também movem. */
export default async function Vendas({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const u = await exigirLogin("cadastros.ver");
  const sp = await searchParams;
  const editar = pode(u, "obrigacoes.editar"), valores = pode(u, "financeiro.ver");
  const todos = vendasEmAndamento(getDb());
  return (
    <>
      <h1 className="so-leitor">Vendas em andamento</h1>
      <Atualizar cada={15000} />
      <Aviso msg={sp.msg} />
      {!todos.length && <div className="card"><p className="muted" style={{ margin: 0 }}>Nenhum contato novo ainda. Quem escrever e for marcado como novo contato aparece aqui.</p></div>}
      <div className="wa-funil">
        {(Object.keys(ETAPAS) as Etapa[]).map((e) => {
          const l = todos.filter((c) => c.etapa === e), total = l.reduce((t, c) => t + (c.proposta?.valor_centavos ?? 0), 0);
          return (
            <section key={e} className={`wa-col ${e}${l.length ? "" : " vz"}`} aria-label={ETAPAS[e]}>
              <h2>{ETAPAS[e]} <span>{l.length}{valores && total ? ` · ${brl(total)}` : ""}</span></h2>
              {l.map((c) => (
                <article key={c.id} className={`wa-neg${c.parado ? " par" : ""}`}>
                  <b>{c.titulo}</b>
                  <span>{[c.interesse, c.origem].filter(Boolean).join(" · ") || "Sem detalhes"}</span>
                  {valores && c.proposta && <span className="v">{brl(c.proposta.valor_centavos)}</span>}
                  {c.espera_desde && <span className="neg">Esperando sua resposta</span>}
                  {c.parado && <span className="neg">Parado há {plural(c.parado, "dia")}</span>}
                  <div className="wa-neg-pe"><Link className="btn mini sec" href={`/whatsapp?f=todas&c=${c.id}`}>Abrir conversa</Link>
                    {editar && <EscolherEtapa id={c.id} etapa={c.etapa} etapas={ETAPAS} acao={etapaAcao} nome={c.titulo} />}</div>
                </article>
              ))}
              {!l.length && <p className="muted">Ninguém aqui.</p>}
            </section>
          );
        })}
      </div>
    </>
  );
}
