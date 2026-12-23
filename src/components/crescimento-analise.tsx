import Link from "next/link";
import type { Alerta, Analise, Etapa } from "@/lib/analise-crescimento";
import { variacao } from "@/lib/analise-crescimento";
import { brl, plural } from "@/lib/util";

const n0 = (v: number) => Math.round(v).toLocaleString("pt-BR");
const pct = (v: number) => `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
export const tomNota = (n: number) => (n >= 8 ? "ok" : n >= 5 ? "warn" : "bad");

export function Funil({ etapas, compacto = false }: { etapas: Etapa[]; compacto?: boolean }) {
  return (
    <div className={`funil${compacto ? " compacto" : ""}`}>
      {etapas.map((e, i) => {
        const v = e.valor !== null && e.anterior !== null ? variacao(e.valor, e.anterior) : null;
        return (
          <div key={e.rot} className="funil-etapa">
            {i > 0 && <div className="funil-taxa">{e.taxa != null ? pct(e.taxa) : ""}</div>}
            <div className="funil-caixa">
              <div className="rot">{e.rot}</div>
              <div className="val">{e.valor === null ? <span className="muted">—</span> : n0(e.valor)}</div>
              <div className={`det ${v === null ? "muted" : v >= 0 ? "pos" : "neg"}`}>{v === null ? (e.valor === null ? "sem dados" : "sem comparação") : <>{v >= 0 ? "▲" : "▼"} {pct(Math.abs(v))}</>}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ListaAlertas({ alertas, max }: { alertas: Alerta[]; max?: number }) {
  const l = max ? alertas.slice(0, max) : alertas;
  if (!l.length) return <p className="muted">Nada pedindo atenção. ✓</p>;
  return (
    <ul className="alertas">
      {l.map((a, i) => (
        <li key={i} className={`alerta ${a.nivel}`}>
          <div className="alerta-corpo">
            <div><span className={`tag ${a.nivel}`}>{a.nivel === "bad" ? "Ruim" : "Atenção"}</span> <span className="muted">{a.area}</span></div>
            <b>{a.titulo}</b>
            <div className="muted">{a.conta}</div>
            <div>{a.acao}</div>
          </div>
          {a.href && <Link className="btn sec mini" href={a.href}>Resolver →</Link>}
        </li>
      ))}
    </ul>
  );
}

/** A nota só é cheia com site e WhatsApp ligados; sem nenhum dos dois não há o que avaliar. */
export function notaTela(a: Pick<Analise, "nota" | "temSite" | "temWhats">): { val: string; tom: string; det: string } {
  if (!a.temSite && !a.temWhats) return { val: "—", tom: "", det: "faltam os dados do site e do WhatsApp" };
  const falta = !a.temSite ? "sem os dados do site" : !a.temWhats ? "sem os dados do WhatsApp" : "";
  return { val: a.nota.toLocaleString("pt-BR"), tom: falta && a.nota >= 8 ? "" : tomNota(a.nota), det: falta };
}

export function Saldo({ s }: { s: Analise["saldo"] }) {
  const tom = s.mrr > 0 ? "pos" : s.mrr < 0 ? "neg" : "";
  return (
    <div>
      <div className={`val ${tom}`}>{s.mrr > 0 ? "+" : ""}{brl(s.mrr)}<small>/mês</small></div>
      <div className="det">{s.novos.clientes ? `entrou ${plural(s.novos.clientes, "cliente")} (${brl(s.novos.mrr)})` : "ninguém entrou"} · {s.perdidos.clientes ? `saiu ${plural(s.perdidos.clientes, "cliente")} (${brl(s.perdidos.mrr)})` : "ninguém saiu"}</div>
    </div>
  );
}
