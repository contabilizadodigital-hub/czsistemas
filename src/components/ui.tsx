import { Icone, type NomeIcone } from "./icones";
import { CampoMes } from "./campos";
import { BotaoConfirmar } from "./acoes";
import Link from "next/link";
import { brl, nomeMes, somarMeses } from "@/lib/util";

export function Aviso({ msg }: { msg?: string }) {
  if (!msg) return null;
  const erro = /falha|erro|^não foi possível/i.test(msg);
  return <div className={`aviso${erro ? " erro" : ""}`}>{msg}</div>;
}

/** "?" com explicação curta: aparece ao passar o mouse ou ao focar com o teclado. */
export function Ajuda({ texto, rotulo = "Ajuda" }: { texto: string; rotulo?: string }) {
  return (
    <span className="ajuda" tabIndex={0} role="note" aria-label={`${rotulo}: ${texto}`}>
      ?<span className="ajuda-texto" aria-hidden="true">{texto}</span>
    </span>
  );
}

export function Kpi({ rot, val, det, tom, ajuda, icone, solido }: {
  rot: string; val: string; det?: string; tom?: "pos" | "neg"; ajuda?: string; icone?: NomeIcone; /** cartão principal, na cor de destaque */ solido?: boolean;
}) {
  const corpo = (
    <div>
      <div className="rot">{rot}{ajuda && <> <Ajuda texto={ajuda} rotulo={rot} /></>}</div>
      <div className={`val ${tom ?? ""}`}>{val}</div>
      {det && <div className="det">{det}</div>}
    </div>
  );
  return (
    <div className={`card kpi${icone ? " com-icone" : ""}${solido ? " solido" : ""}`}>
      {icone && <span className="kpi-ic"><Icone n={icone} /></span>}{corpo}
    </div>
  );
}

const TAGS: Record<string, [string, string]> = {
  paga: ["ok", "Paga"], pendente: ["info", "Pendente"], atrasada: ["bad", "Atrasada"], cancelada: ["", "Cancelada"],
  a_pagar: ["warn", "A pagar"], ativa: ["ok", "Ativa"], suspensa: ["warn", "Suspensa"],
  producao: ["ok", "Produção"], homologacao: ["warn", "Homologação"], desenvolvimento: ["info", "Desenvolvimento"],
  pausado: ["", "Pausado"], ok: ["ok", "Certo"], erro: ["bad", "Erro"], ignorado: ["", "Ignorado"],
  bom: ["ok", "Bom"], atencao: ["warn", "Atenção"], ruim: ["bad", "Agir"], info: ["info", "Informação"],
};
export function Tag({ s }: { s: string }) {
  const [cls, rot] = TAGS[s] ?? ["", s];
  return <span className={`tag ${cls}`}>{rot}</span>;
}

export function statusFatura(status: string, vencimento: string, hojeISO: string) {
  return status === "pendente" && vencimento < hojeISO ? "atrasada" : status;
}

type Serie = { nome: string; cor: string; valores: number[] };

/** Barras agrupadas/empilhadas em SVG puro. */
export function Barras({ rotulos, series, empilhar = [], linha, formato, rotulo }: {
  rotulos: string[]; series: Serie[]; empilhar?: string[][]; linha?: Serie;
  /** formata os valores (padrão: dinheiro em centavos) */ formato?: (v: number) => string;
  /** formata o rótulo do eixo x (padrão: competência "2026-12" → "dez/26") */ rotulo?: (r: string) => string;
}) {
  const fmt = formato ?? ((v: number) => brl(v));
  const fmtEixo = formato ?? ((t: number) => (Math.abs(t) >= 100000 ? `${(t / 100000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : brl(t).replace(",00", "")));
  const rot = rotulo ?? nomeMes;
  const passo = Math.max(1, Math.ceil(rotulos.length / 12)); // não amontoa os rótulos em séries diárias
  const W = 640, H = 230, PAD_L = 66, PAD_B = 28, PAD_T = 10;
  const grupos: Serie[][] = empilhar.length
    ? empilhar.map((g) => series.filter((s) => g.includes(s.nome)))
    : series.map((s) => [s]);
  const totais = rotulos.map((_, i) => grupos.map((g) => g.reduce((t, s) => t + Math.max(0, s.valores[i]), 0)));
  const valsLinha = linha?.valores ?? [];
  const max = Math.max(1, ...totais.flat(), ...valsLinha);
  const min = Math.min(0, ...valsLinha);
  const alt = H - PAD_B - PAD_T;
  const y = (v: number) => PAD_T + alt - ((v - min) / (max - min)) * alt;
  const larg = (W - PAD_L) / rotulos.length;
  const bw = Math.min(28, (larg * 0.7) / grupos.length);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => min + (max - min) * t);
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD_L} x2={W} y1={y(t)} y2={y(t)} stroke="var(--border)" />
            <text x={PAD_L - 6} y={y(t) + 4} textAnchor="end" fontSize="12" fill="var(--muted)">
              {fmtEixo(t)}
            </text>
          </g>
        ))}
        {rotulos.map((r, i) => {
          const x0 = PAD_L + i * larg + (larg - bw * grupos.length) / 2;
          return (
            <g key={r}>
              {grupos.map((g, gi) => {
                let base = 0;
                return g.map((s) => {
                  const v = Math.max(0, s.valores[i]);
                  const el = (
                    <rect key={s.nome} x={x0 + gi * bw + 1} width={bw - 2} y={y(base + v)} height={y(base) - y(base + v)}
                      fill={s.cor} rx="2"><title>{`${s.nome} · ${rot(r)}: ${fmt(s.valores[i])}`}</title></rect>
                  );
                  base += v;
                  return el;
                });
              })}
              {i % passo === 0 && (
                <text x={rotulos.length > 12 ? Math.min(PAD_L + i * larg + larg / 2, W - 18) : PAD_L + i * larg + larg / 2} y={H - 8} textAnchor="middle" fontSize="12" fill="var(--muted)">
                  {rot(r)}
                </text>
              )}
            </g>
          );
        })}
        {linha && (
          <polyline fill="none" stroke={linha.cor} strokeWidth="2"
            points={valsLinha.map((v, i) => `${PAD_L + i * larg + larg / 2},${y(v)}`).join(" ")} />
        )}
        {linha && valsLinha.map((v, i) => (
          <circle key={i} cx={PAD_L + i * larg + larg / 2} cy={y(v)} r={valsLinha.length > 45 ? 1.5 : 3} fill={linha.cor}>
            <title>{`${linha.nome} · ${rot(rotulos[i])}: ${fmt(v)}`}</title>
          </circle>
        ))}
      </svg>
      <div className="legenda">
        {[...series, ...(linha ? [linha] : [])].map((s) => (
          <span key={s.nome}><span className="dot" style={{ background: s.cor }} />{s.nome}</span>
        ))}
      </div>
    </div>
  );
}

/**
 * Seletor de mês único das telas: ← mês anterior · mês/ano (muda na hora, sem botão "Ver") · próximo mês →.
 * `manter` leva junto os outros filtros da tela (aba, sistema, status…).
 */
export function SeletorMes({ caminho, competencia, nome = "competencia", rotulo = "Competência", manter = {} }: {
  caminho: string; competencia: string; nome?: string; rotulo?: string; manter?: Record<string, string | undefined>;
}) {
  const extra = Object.entries(manter).filter((e): e is [string, string] => Boolean(e[1]));
  const link = (mes: string) => `${caminho}?${new URLSearchParams([...extra, [nome, mes]])}`;
  const ant = somarMeses(competencia, -1), prox = somarMeses(competencia, 1);
  return (
    <div className="acoes seletor-mes">
      <Link className="btn sec" href={link(ant)} aria-label={`Mês anterior: ${nomeMes(ant)}`}>←<span className="so-pc-in"> {nomeMes(ant)}</span></Link>
      <form className="linha" action={caminho}>
        {extra.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <CampoMes rotulo={rotulo} name={nome} defaultValue={competencia} enviarAoMudar />
        <noscript><button className="sec" type="submit">Ver</button></noscript>
      </form>
      <Link className="btn sec" href={link(prox)} aria-label={`Próximo mês: ${nomeMes(prox)}`}><span className="so-pc-in">{nomeMes(prox)} </span>→</Link>
    </div>
  );
}

/** Um formulário por ação: o status vai num campo oculto (não depende do botão "submitter"). */
export function AcaoStatus({ action, id, status, rotulo, voltar, classe = "mini", extra, children, confirmar }: {
  action: (f: FormData) => Promise<void>; id: number; status: string; rotulo: string;
  voltar?: string; classe?: string; extra?: Record<string, string | number>; children?: React.ReactNode;
  /** ações que cancelam ou desfazem: pede confirmação numa janela antes de enviar */
  confirmar?: { titulo: string; texto: React.ReactNode; botao?: string; perigo?: boolean };
}) {
  return (
    <form action={action} className="acoes">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      {voltar && <input type="hidden" name="voltar" value={voltar} />}
      {extra && Object.entries(extra).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children}
      {confirmar
        ? <BotaoConfirmar rotulo={rotulo} classe={classe} titulo={confirmar.titulo} texto={confirmar.texto} confirmar={confirmar.botao} perigo={confirmar.perigo ?? true} />
        : <button className={classe} type="submit">{rotulo}</button>}
    </form>
  );
}

/**
 * Saldo mês a mês com a linha da reserva mínima: barra verde acima da reserva, amarela abaixo, vermelha negativa.
 */
export function GraficoSaldo({ rotulos, saldos, reserva }: { rotulos: string[]; saldos: number[]; reserva: number }) {
  const W = 760, H = 220, PAD_L = 64, PAD_B = 26, PAD_T = 12;
  const max = Math.max(1, reserva, ...saldos), min = Math.min(0, ...saldos);
  const alt = H - PAD_B - PAD_T;
  const y = (v: number) => PAD_T + alt - ((v - min) / (max - min)) * alt;
  const larg = (W - PAD_L) / Math.max(1, rotulos.length);
  const bw = Math.min(34, larg * 0.62);
  const eixo = (t: number) => (Math.abs(t) >= 100000 ? `${(t / 100000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : brl(t).replace(",00", ""));
  const cor = (v: number) => (v < 0 ? "var(--bad)" : reserva > 0 && v < reserva ? "#f59e0b" : "#22c55e");
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Saldo previsto mês a mês">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => min + (max - min) * f).map((t) => (
          <g key={t}>
            <line x1={PAD_L} x2={W} y1={y(t)} y2={y(t)} stroke="var(--border)" />
            <text x={PAD_L - 6} y={y(t) + 4} textAnchor="end" fontSize="12" fill="var(--muted)">{eixo(t)}</text>
          </g>
        ))}
        {saldos.map((v, i) => {
          const x = PAD_L + i * larg + (larg - bw) / 2;
          const topo = Math.min(y(v), y(0)), h = Math.max(1, Math.abs(y(v) - y(0)));
          return (
            <g key={rotulos[i]}>
              <rect x={x} y={topo} width={bw} height={h} rx="3" fill={cor(v)}><title>{`${nomeMes(rotulos[i])}: ${brl(v)}`}</title></rect>
              <text x={PAD_L + i * larg + larg / 2} y={H - 8} textAnchor="middle" fontSize="12" fill="var(--muted)">{nomeMes(rotulos[i])}</text>
            </g>
          );
        })}
        {reserva > 0 && <>
          <line x1={PAD_L} x2={W} y1={y(reserva)} y2={y(reserva)} stroke="#f59e0b" strokeWidth="2" strokeDasharray="6 4" />
        </>}
      </svg>
      <div className="legenda">
        <span><span className="dot" style={{ background: "#22c55e" }} />Saldo previsto</span>
        {reserva > 0 && <span><span className="dot" style={{ background: "#f59e0b" }} />Abaixo da reserva</span>}
        {reserva > 0 && <span><span style={{ display: "inline-block", width: 16, borderTop: "2px dashed #f59e0b", verticalAlign: "middle", marginRight: 6 }} />Reserva mínima {brl(reserva)}</span>}
        <span><span className="dot" style={{ background: "var(--bad)" }} />Negativo</span>
      </div>
    </div>
  );
}
