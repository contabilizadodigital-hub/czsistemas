import { Ajuda, Barras } from "@/components/ui";
import type { Detalhe, Dia, ResumoVisitas } from "@/lib/visitas-site";
import { nomeOrigem, nomePagina } from "@/lib/visitas-site";
import { variacao } from "@/lib/analise-crescimento";
import { dataBR } from "@/lib/util";

const n0 = (v: number) => Math.round(v).toLocaleString("pt-BR");
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

function Num({ rot, a, b, ajuda }: { rot: string; a: number | null; b: number | null; ajuda?: string }) {
  const v = a !== null && b !== null ? variacao(a, b) : null;
  return (
    <div className="card kpi">
      <div className="rot">{rot}{ajuda && <> <Ajuda texto={ajuda} rotulo={rot} /></>}</div>
      <div className="val">{a === null ? "—" : n0(a)}</div>
      <div className="det">{a === null ? "sem dados" : b === null ? "sem comparação" : v === null ? (a ? "0 no período anterior" : "igual ao período anterior") : <span className={v > 0 ? "pos" : v < 0 ? "neg" : ""}>{v === 0 ? "igual ao período anterior" : `${v > 0 ? "▲" : "▼"} ${n0(Math.abs(v) * 100)}% vs. anterior`}</span>}</div>
    </div>
  );
}

/** Até onde os números vão: contador começou no meio do período ou falta sincronizar. */
export function AvisoAlcance({ r }: { r: ResumoVisitas }) {
  const { periodo: p, estado: e } = r;
  if (!r.atual) return null;
  return <>
    {e.desde! > p.de && <> O contador do site começou em {dataBR(e.desde)}: antes disso não há dados.</>}
    {e.ate! < p.ate ? <> Visitas lidas até {dataBR(e.ate)}.</>
      : !r.anterior && <> Sem comparação: o contador do site não cobre todo o período anterior.</>}
  </>;
}

/** Marketing › Métricas do site: o contador do próprio site, com as mesmas contas do admin do Portal. */
export function VisitasSite({ r, dias, d }: { r: ResumoVisitas; dias: Dia[]; d: Detalhe }) {
  const { atual: a, anterior: b, periodo: p, estado: e } = r;
  if (!a) return (
    <div className="card muted">{!e.ate ? (d.erro ? "Ainda não há visitas guardadas aqui." : "As visitas ainda não foram lidas. Clique em Atualizar agora.")
      : !e.desde ? "O contador do site ainda não tem nenhum registro."
      : e.desde > p.ate ? `Sem dados neste período: o contador do site começou em ${dataBR(e.desde)}.` : `Sem dados neste período: as visitas foram lidas até ${dataBR(e.ate)}.`}</div>
  );
  const l = d.listas, totOrigens = l?.origens.reduce((t, o) => t + o.n, 0) ?? 0;
  const vazio = <p className="muted" style={{ margin: 0 }}>Nada neste período.</p>;
  return (
    <>
      <div className="grid kpis de-quatro">
        <Num rot="Visitas" a={a.entradas} b={b?.entradas ?? null} ajuda="Chegadas de fora do site, sem contar a navegação de uma página para outra. É a mesma conta do admin do Portal." />
        <Num rot="Páginas vistas" a={a.views} b={b?.views ?? null} />
        <Num rot="Cliques no WhatsApp" a={a.whatsapp} b={b?.whatsapp ?? null} />
        <Num rot="Usos de calculadora" a={a.calculadora} b={b?.calculadora ?? null} />
      </div>

      {l && (d.de !== p.de || d.ate !== p.ate) && <p className="muted" style={{ margin: "0 0 10px" }}>As listas são de {dataBR(d.de)} a {dataBR(d.ate)}, da última vez que o site respondeu.</p>}
      <div className="grid duas" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Por dia</h2>
          <Barras rotulos={dias.map((x) => x.dia)} rotulo={ddmm} formato={n0}
            series={[{ nome: "Visitas", cor: "var(--primary)", valores: dias.map((x) => x.entradas) }]}
            linha={{ nome: "Páginas vistas", cor: "#d97706", valores: dias.map((x) => x.views) }} />
          <details style={{ marginTop: 10 }}>
            <summary className="muted">Ver em tabela</summary>
            <div className="tabela" style={{ maxHeight: 320, overflowY: "auto", marginTop: 8 }}><table>
              <thead><tr><th>Dia</th><th className="num">Visitas</th><th className="num">Páginas vistas</th><th className="num">WhatsApp</th></tr></thead>
              <tbody>{[...dias].reverse().map((x) => <tr key={x.dia}><td>{dataBR(x.dia)}</td><td className="num">{n0(x.entradas)}</td><td className="num">{n0(x.views)}</td><td className="num">{n0(x.whatsapp)}</td></tr>)}</tbody>
            </table></div>
          </details>
        </div>
        {l && (
          <div className="card">
            <h2>De onde vieram</h2>
            {!l.origens.length ? vazio : (
              <div className="tabela"><table>
                <thead><tr><th>Origem</th><th className="num">Visitas</th><th className="num">Parte</th></tr></thead>
                <tbody>{l.origens.map((x) => <tr key={x.origem}><td>{nomeOrigem(x.origem)}</td><td className="num">{n0(x.n)}</td><td className="num">{Math.round((x.n / (totOrigens || 1)) * 100)}%</td></tr>)}</tbody>
              </table></div>
            )}
          </div>
        )}
      </div>

      {l && (
          <div className="grid duas">
            <div className="card">
              <h2>Páginas mais vistas</h2>
              {!l.paginas.length ? vazio : (
                <div className="tabela"><table>
                  <thead><tr><th>Página</th><th className="num">Vistas</th><th className="num">Visitas</th><th className="num">WhatsApp</th></tr></thead>
                  <tbody>{l.paginas.map((x) => <tr key={x.pagina}><td style={{ overflowWrap: "anywhere" }}>{nomePagina(x.pagina)}</td><td className="num">{n0(x.views)}</td><td className="num">{n0(x.entradas)}</td><td className="num">{n0(x.whatsapp)}</td></tr>)}</tbody>
                </table></div>
              )}
            </div>
            <div className="card">
              <h2>Botões do WhatsApp mais clicados</h2>
              {!l.botoes.length ? vazio : (
                <div className="tabela"><table>
                  <thead><tr><th>Botão</th><th>Página</th><th className="num">Cliques</th></tr></thead>
                  <tbody>{l.botoes.map((x) => <tr key={`${x.botao}|${x.pagina}`}><td>{x.botao || "Sem nome"}</td><td className="muted" style={{ overflowWrap: "anywhere" }}>{nomePagina(x.pagina)}</td><td className="num">{n0(x.n)}</td></tr>)}</tbody>
                </table></div>
              )}
            </div>
          </div>
      )}
    </>
  );
}
