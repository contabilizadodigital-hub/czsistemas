import Link from "next/link";
import type { Alerta, Analise, Etapa } from "@/lib/analise-crescimento";
import { variacao } from "@/lib/analise-crescimento";
import { brl } from "@/lib/util";

const n0 = (v: number) => Math.round(v).toLocaleString("pt-BR");
const pct = (v: number) => `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
export const tomNota = (n: number) => (n >= 8 ? "ok" : n >= 5 ? "warn" : "bad");

export function Funil({ etapas }: { etapas: Etapa[] }) {
  return (
    <div className="funil">
      {etapas.map((e, i) => {
        const v = e.valor !== null && e.anterior !== null ? variacao(e.valor, e.anterior) : null;
        return (
          <div key={e.rot} className="funil-etapa">
            {i > 0 && <div className="funil-taxa">{e.taxa != null ? pct(e.taxa) : "—"}</div>}
            <div className="funil-caixa">
              <div className="rot">{e.rot}</div>
              <div className="val">{e.valor === null ? <span className="muted">—</span> : n0(e.valor)}</div>
              {v !== null && <div className={`det ${v >= 0 ? "pos" : "neg"}`}>{v >= 0 ? "▲" : "▼"} {pct(Math.abs(v))}</div>}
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

export function Saldo({ s }: { s: Analise["saldo"] }) {
  return (
    <div className="saldo">
      <span className="pos">+{s.novos.clientes} cliente(s) · +{brl(s.novos.mrr)}/mês</span>
      <span className="neg">−{s.perdidos.clientes} · −{brl(s.perdidos.mrr)}/mês</span>
      <b className={s.mrr >= 0 ? "pos" : "neg"}>saldo {s.mrr >= 0 ? "+" : ""}{brl(s.mrr)}/mês</b>
    </div>
  );
}
