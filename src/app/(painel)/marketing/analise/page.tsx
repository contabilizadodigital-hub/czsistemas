import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { origemPainel } from "@/lib/crescimento";
import { LIMITES, lerAnalise } from "@/lib/analise-crescimento";
import { brl, dataBR, hoje } from "@/lib/util";
import { Ajuda } from "@/components/ui";
import { AvisoAlcance } from "@/components/visitas-site";
import { PERIODOS_VISITAS } from "@/lib/visitas-site";
import { Funil, ListaAlertas, notaTela, Saldo } from "@/components/crescimento-analise";

export const dynamic = "force-dynamic";

export default async function AnaliseCrescimento({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  await exigirLogin("financeiro.ver");
  const db = getDb();
  const a = await lerAnalise(db, hoje(), (await searchParams).p);
  const { estado, periodo } = a.visitas, conectado = Boolean(origemPainel(db));
  const nota = notaTela(a), painelErro = a.erros.some((e) => e.startsWith("Painel"));
  const ruins = a.alertas.filter((x) => x.nivel === "bad").length, atencao = a.alertas.filter((x) => x.nivel === "warn").length;
  return (
    <>
      <div className="barra">
        <span className="muted">{dataBR(periodo.de)} a {dataBR(periodo.ate)}</span>
        <div className="alternar">
          {Object.entries(PERIODOS_VISITAS).map(([k, nome]) => <Link key={k} href={`/marketing/analise?p=${k}`} className={k === periodo.p ? "ativa" : undefined}>{nome}</Link>)}
        </div>
      </div>
      <div className="grid kpis">
        <div className="card kpi"><div className="rot">Nota do período <Ajuda texto="Começa em 10: cada ponto ruim tira 2 e cada ponto de atenção tira 0,5." /></div>
          <div className={`val nota ${nota.tom}`}>{nota.val}{nota.val !== "—" && <small>/10</small>}</div><div className="det">{nota.det || a.periodo}</div></div>
        <div className="card kpi"><div className="rot">Precisa mudar</div><div className={`val ${ruins ? "neg" : ""}`}>{ruins}</div><div className="det">pontos ruins</div></div>
        <div className="card kpi"><div className="rot">Acompanhar</div><div className="val">{atencao}</div><div className="det">pontos de atenção</div></div>
        <div className="card kpi"><div className="rot">Carteira no período</div><Saldo s={a.saldo} /></div>
      </div>

      <div className="card">
        <h2>{a.painel ? "Do Instagram ao cliente" : "Do site ao cliente"} <Ajuda texto="Cada número é do mesmo período. O percentual entre as caixas é quantos passaram para a etapa seguinte. ▲▼ compara com o período anterior." /></h2>
        <Funil etapas={a.funil} />
        {a.temSite && <p className="muted" style={{ marginTop: 8 }}><AvisoAlcance r={a.visitas} /></p>}
        {painelErro && <p className="muted" style={{ marginTop: 8 }}>O painel de marketing não respondeu: o alcance pode ficar vazio. <Link href="/marketing/crescimento?aba=visao">Ver o erro</Link>.</p>}
        {(!a.temSite || !a.temWhats) && <p className="muted" style={{ marginTop: 8 }}>
          {!a.temSite && (!conectado ? <>Sem o site conectado, as visitas e os cliques ficam vazios. <Link href="/integracoes#conectar">Conectar site</Link>. </>
            : estado.erro ? <>{estado.erro}. <Link href={`/marketing/crescimento?p=${periodo.p}`}>Ver Métricas do site</Link>. </>
            : !estado.ate ? <>As visitas do site ainda não foram lidas: elas entram na próxima sincronização do Portal. </>
            : <>O contador do site não tem registro neste período{estado.desde ? ` (começou em ${dataBR(estado.desde)})` : ""}. </>)}
          {!a.temWhats && <>Sem conversas na Central, os contatos do WhatsApp ficam vazios. <Link href="/whatsapp">Abrir o WhatsApp</Link>.</>}</p>}
      </div>

      <div className="card">
        <h2>O que fazer <Ajuda texto={`Referências usadas: site→WhatsApp ${LIMITES.siteParaWhats * 100}%, propostas fechadas ${LIMITES.propostaFecha * 100}%, ${LIMITES.postsMes} posts/mês, queda de ${LIMITES.queda * 100}% (grave ${LIMITES.quedaGrave * 100}%).`} /></h2>
        <ListaAlertas alertas={a.alertas} />
      </div>

      {a.canais.length > 0 && (
        <div className="card tabela">
          <h2>Canais que trazem cliente</h2>
          <table>
            <thead><tr><th>Canal</th><th className="num">Contatos</th><th className="num">Fechados</th><th className="num">Conversão</th><th className="num">Receita/mês</th></tr></thead>
            <tbody>
              {a.canais.map((c) => (
                <tr key={c.canal} className={c.nivel === "bad" ? "linha-ruim" : undefined}>
                  <td>{c.canal}{c.nivel === "bad" && <> <span className="tag bad">não fecha</span></>}</td>
                  <td className="num">{c.leads}</td><td className="num">{c.fechados}</td>
                  <td className="num">{c.leads ? `${Math.round((c.fechados / c.leads) * 100)}%` : "—"}</td>
                  <td className="num">{brl(c.receita)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      
    </>
  );
}
