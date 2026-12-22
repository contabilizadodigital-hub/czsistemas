import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { LIMITES, lerAnalise } from "@/lib/analise-crescimento";
import { brl, hoje } from "@/lib/util";
import { Ajuda } from "@/components/ui";
import { Funil, ListaAlertas, Saldo, tomNota } from "@/components/crescimento-analise";

export const dynamic = "force-dynamic";

export default async function AnaliseCrescimento() {
  await exigirLogin("financeiro.ver");
  const a = await lerAnalise(getDb(), hoje());
  const ruins = a.alertas.filter((x) => x.nivel === "bad").length, atencao = a.alertas.filter((x) => x.nivel === "warn").length;
  return (
    <>
      <div className="grid kpis">
        <div className="card kpi"><div className="rot">Nota do período <Ajuda texto="Começa em 10: cada ponto ruim tira 2 e cada ponto de atenção tira 0,5." /></div>
          <div className={`val nota ${tomNota(a.nota)}`}>{a.nota.toLocaleString("pt-BR")}</div><div className="det">{a.periodo}{!a.temSite || !a.temZap ? " · parcial" : ""}</div></div>
        <div className="card kpi"><div className="rot">Ruim</div><div className={`val ${ruins ? "neg" : ""}`}>{ruins}</div><div className="det">precisa mudar</div></div>
        <div className="card kpi"><div className="rot">Atenção</div><div className="val">{atencao}</div><div className="det">acompanhar</div></div>
        <div className="card kpi"><div className="rot">Carteira no período</div><Saldo s={a.saldo} /></div>
      </div>

      <div className="card">
        <h2>Do Instagram ao cliente <Ajuda texto="Cada número é do mesmo período. O percentual entre as caixas é quantos passaram para a etapa seguinte. ▲▼ compara com o período anterior." /></h2>
        <Funil etapas={a.funil} />
        {(!a.temSite || !a.temZap) && <p className="muted" style={{ marginTop: 8 }}>
          {!a.temSite && <>Sem o site conectado, as três primeiras etapas ficam vazias. </>}
          {!a.temZap && <>Sem o ZapFlow, os contatos do WhatsApp ficam vazios. </>}
          <Link href="/integracoes#conectar">Conectar</Link></p>}
      </div>

      <div className="card">
        <h2>O que fazer <Ajuda texto={`Referências usadas: site→WhatsApp ${LIMITES.siteParaWhats * 100}%, propostas fechadas ${LIMITES.propostaFecha * 100}%, ${LIMITES.postsMes} posts/mês, queda de ${LIMITES.queda * 100}% (grave ${LIMITES.quedaGrave * 100}%), custo por cliente até ${LIMITES.cacTickets}× o honorário mensal.`} /></h2>
        <ListaAlertas alertas={a.alertas} />
      </div>

      {a.canais.length > 0 && (
        <div className="card tabela">
          <h2>Canais que trazem cliente</h2>
          <table>
            <thead><tr><th>Canal</th><th className="num">Contatos</th><th className="num">Fechados</th><th className="num">Conversão</th><th className="num">Receita/mês</th><th className="num so-pc">Gasto</th><th className="num so-pc">Custo por cliente</th></tr></thead>
            <tbody>
              {a.canais.map((c) => (
                <tr key={c.canal} className={c.nivel === "bad" ? "linha-ruim" : undefined}>
                  <td>{c.canal}{c.nivel === "bad" && <> <span className="tag bad">não fecha</span></>}</td>
                  <td className="num">{c.leads}</td><td className="num">{c.fechados}</td>
                  <td className="num">{c.leads ? `${Math.round((c.fechados / c.leads) * 100)}%` : "—"}</td>
                  <td className="num">{brl(c.receita)}</td><td className="num so-pc">{c.gasto ? brl(c.gasto) : "—"}</td>
                  <td className="num so-pc">{c.cac !== null ? brl(c.cac) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {a.erros.length > 0 && <p className="muted">Não foi possível ler: {a.erros.join(" · ")}</p>}
    </>
  );
}
