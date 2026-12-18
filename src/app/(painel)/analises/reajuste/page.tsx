import Link from "next/link";
import { sistemaZapflow } from "@/lib/fechados";
import { CampoMes } from "@/components/campos";
import { BotaoConfirmar } from "@/components/acoes";
import { exigirLogin } from "@/lib/auth";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { todasConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { historico, listaReajustes, montarAviso, proximoMes, valorSugerido, type LinhaReajuste } from "@/lib/reajuste";
import { pode, temEquipe } from "@/lib/usuarios";
import { brl, dataBR, hoje, nomeMes, paraCentavos, somarMeses, valorMensal } from "@/lib/util";
import { Aviso, Kpi } from "@/components/ui";
import { PedidoTexto } from "@/components/documentos";
import {
  adiarReajusteAcao, aplicarReajusteAcao, atualizarIndicesAcao, cancelarAdiamentoAcao, desfazerReajusteAcao, registrarAvisoReajuste, salvarConfigReajuste,
} from "../../acoes-reajuste";

type SP = Promise<{ ver?: string; a?: string; v?: string; m?: string; msg?: string }>;
const VER: [string, string][] = [["", "Para reajustar"], ["adiados", "Adiados"], ["todos", "Todas as assinaturas"], ["historico", "Reajustes feitos"]];
const CICLO: Record<string, string> = { mensal: "mensal", trimestral: "trimestral", anual: "anual" };
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Reajuste anual dos honorários. A Central aponta quem está há 12+ meses no mesmo valor e calcula pelo índice;
 * você avisa o cliente e aplica com um clique, escolhendo a partir de que mês vale. Nada muda sozinho.
 */
export default async function Reajustes({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "financeiro.editar");
  const sp = await searchParams;
  const ver = sp.ver ?? "";
  const db = getDb();
  const cfg = todasConfig(db);
  const equipe = temEquipe(db);
  const d = hoje();
  const todas = listaReajustes(db, d, cfg.indice_reajuste_pct);
  const para = todas.filter((l) => l.situacao === "reajustar");
  const lista = ver === "todos" ? todas : ver === "adiados" ? todas.filter((l) => l.situacao === "adiado") : para;
  const ganho = para.reduce((t, l) => t + valorMensal({ ciclo: l.ciclo, valor_centavos: l.sugerido - l.valor }), 0);
  const sel = sp.a ? todas.find((l) => String(l.assinatura_id) === sp.a) : undefined;
  const qs = (k: Record<string, string | undefined>) => {
    const p = new URLSearchParams(ver ? { ver } : {});
    for (const [a, b] of Object.entries(k)) b ? p.set(a, b) : p.delete(a);
    const s = p.toString();
    return `/analises/reajuste${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <p className="sub">
        Quem está há 12 meses ou mais com o mesmo honorário e quanto fica pelo {cfg.indice_reajuste_nome}. Você avisa o cliente,
        escolhe a partir de que mês vale e aplica. Todo reajuste pode ser desfeito.
      </p>
      <Aviso msg={sp.msg} />

      <div className="grid kpis">
        <Kpi rot="Para reajustar" val={String(para.length)} det="12+ meses no mesmo valor" tom={para.length ? "neg" : undefined} />
        <Kpi rot="Ganho por mês se aplicar" val={cfg.indice_reajuste_pct > 0 ? `+${brl(ganho)}` : "—"} det={cfg.indice_reajuste_pct > 0 ? `${cfg.indice_reajuste_nome} de ${cfg.indice_reajuste_pct.toLocaleString("pt-BR")}%` : "informe o índice abaixo"} tom={ganho > 0 ? "pos" : undefined} />
        <Kpi rot="Já avisados" val={String(para.filter((l) => l.avisadoEm).length)} det="aguardando aplicar" />
        <Kpi rot="Adiados" val={String(todas.filter((l) => l.situacao === "adiado").length)} det="voltam para a lista na data" />
      </div>

      {editar && cfg.indice_reajuste_pct <= 0 && (
        <div className="aviso">Informe o acumulado do índice em 12 meses (em “Índice e mensagem”, no fim da página) para a Central calcular o valor novo.</div>
      )}

      {sel && <Painel l={sel} sp={sp} cfg={cfg} editar={editar} voltar={qs({ a: sp.a, v: sp.v, m: sp.m })} fechar={qs({ a: undefined, v: undefined, m: undefined })} hojeISO={d} />}

      <div className="abas">
        {VER.map(([k, r]) => <Link key={k} className={ver === k ? "ativa" : ""} href={k ? `/analises/reajuste?ver=${k}` : "/analises/reajuste"}>{r}</Link>)}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        {ver === "historico" ? <Historico editar={editar} equipe={equipe} /> : lista.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>{ver === "" ? "Ninguém com 12 meses ou mais sem reajuste." : "Nada aqui."}</p>
        ) : (
          <div className="tabela"><table>
            <thead><tr><th>Cliente</th><th>Plano</th><th className="num">Valor atual</th><th>Mesmo valor desde</th><th className="num">Pelo índice</th><th>Situação</th><th></th></tr></thead>
            <tbody>
              {lista.map((l) => (
                <tr key={l.assinatura_id} style={l.assinatura_id === sel?.assinatura_id ? { background: "var(--primary-weak)" } : undefined}>
                  <td><Link href={`/clientes?id=${l.cliente_id}`}>{l.cliente}</Link></td>
                  <td>{l.plano}<div className="muted">{l.sistema.split(" (")[0]} · {CICLO[l.ciclo] ?? l.ciclo}{l.externo ? " · vem do site" : ""}</div></td>
                  <td className="num">{brl(l.valor)}</td>
                  <td>{nomeMes(l.desde)}<div className={l.meses >= 12 ? "neg" : "muted"}>{l.meses} {l.meses === 1 ? "mês" : "meses"}</div></td>
                  <td className="num">{l.sugerido !== l.valor ? <>{brl(l.sugerido)}<div className="muted">+{brl(l.sugerido - l.valor)}</div></> : <span className="muted">—</span>}</td>
                  <td>
                    {l.situacao === "adiado" ? <><span className="tag info">adiado até {nomeMes(l.adiadoAte!)}</span>{l.adiadoMotivo && <div className="muted">{l.adiadoMotivo}</div>}</>
                      : l.avisadoEm ? <span className="tag warn">avisado em {dataBR(l.avisadoEm)}</span>
                      : l.situacao === "reajustar" ? <span className="tag bad">não avisado</span> : <span className="muted">em dia</span>}
                  </td>
                  <td><div className="acoes" style={{ justifyContent: "flex-end" }}>
                    {l.situacao === "adiado" && editar
                      ? <form action={cancelarAdiamentoAcao}><input type="hidden" name="assinatura_id" value={l.assinatura_id} /><button className="mini sec" type="submit">Tirar adiamento</button></form>
                      : <Link className="btn" style={{ padding: "5px 11px", fontSize: 13 }} href={qs({ a: String(l.assinatura_id) })}>Reajustar</Link>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>
          “Mesmo valor desde” olha o último reajuste feito aqui ou, se não houver, a última vez que o valor das faturas mudou (ou o início da assinatura).
        </p>
      </div>

      {editar && (
        <details className="card">
          <summary><strong>Índice e mensagem</strong></summary>
          <form action={atualizarIndicesAcao} className="linha" style={{ marginTop: 12, alignItems: "center", gap: 10 }}>
            <input type="hidden" name="voltar" value={qs({})} />
            <span style={{ fontSize: 14 }}>
              {cfg.indices_bcb
                ? <>Banco Central, 12 meses até {nomeMes(Object.values(cfg.indices_bcb.indices)[0]?.ate ?? "")}:{" "}
                    {Object.entries(cfg.indices_bcb.indices).map(([n, i]) => `${n} ${i.pct.toLocaleString("pt-BR")}%`).join(" · ")}{" "}
                    <span className="muted">(consulta em {dataBR(cfg.indices_bcb.consultado_em.slice(0, 10))})</span></>
                : <span className="muted">IPCA, INPC e IGP-M acumulados em 12 meses, direto do Banco Central (gratuito).</span>}
              {cfg.indices_bcb?.erro && <span className="neg"> · última tentativa falhou: {cfg.indices_bcb.erro}</span>}
            </span>
            <button type="submit" className="sec mini">Atualizar pelo Banco Central</button>
          </form>
          <form action={salvarConfigReajuste} className="campo" style={{ gap: 10, marginTop: 12 }}>
            <input type="hidden" name="voltar" value={qs({})} />
            <div className="linha">
              <label>Índice<input name="indice_nome" defaultValue={cfg.indice_reajuste_nome} list="indices-bcb" style={{ width: 120 }} /></label>
              <datalist id="indices-bcb"><option value="IPCA" /><option value="INPC" /><option value="IGP-M" /></datalist>
              <label>Acumulado 12 meses (%)<input name="indice_pct" defaultValue={cfg.indice_reajuste_pct ? String(cfg.indice_reajuste_pct).replace(".", ",") : ""} inputMode="decimal" placeholder="ex.: 4,5" style={{ width: 120 }} /></label>
            </div>
            <p className="muted" style={{ margin: 0 }}>Com IPCA, INPC ou IGP-M, “Atualizar pelo Banco Central” preenche o acumulado. Outro índice: digite o percentual.</p>
            <label className="campo">Mensagem de aviso
              <textarea name="modelo" rows={6} defaultValue={cfg.reajuste_modelo} style={{ width: "100%" }} /></label>
            <p className="muted" style={{ margin: 0 }}>Campos: {"{nome}"}, {"{plano}"}, {"{indice}"}, {"{percentual}"}, {"{valor_atual}"}, {"{valor_novo}"} e {"{mes}"} (a partir de quando).</p>
            <div><button type="submit">Salvar</button></div>
          </form>
        </details>
      )}
    </>
  );
}

function Painel({ l, sp, cfg, editar, voltar, fechar, hojeISO }: {
  l: LinhaReajuste; sp: { v?: string; m?: string }; cfg: ReturnType<typeof todasConfig>; editar: boolean; voltar: string; fechar: string; hojeISO: string;
}) {
  let novo = l.sugerido !== l.valor ? l.sugerido : valorSugerido(l.valor, 0);
  try { if (sp.v) novo = paraCentavos(sp.v); } catch { /* mantém o sugerido */ }
  const aplicarEm = /^\d{4}-\d{2}$/.test(sp.m ?? "") ? sp.m! : proximoMes(hojeISO);
  const pct = l.valor ? ((novo - l.valor) / l.valor) * 100 : 0;
  const texto = montarAviso(cfg.reajuste_modelo, l, novo, aplicarEm, cfg.indice_reajuste_nome, cfg.indice_reajuste_pct);
  return (
    <div className="card" style={{ marginBottom: 16, borderColor: "rgba(99,102,241,.35)" }}>
      <div className="barra" style={{ marginBottom: 8 }}>
        <div>
          <h2 style={{ marginBottom: 2 }}>Reajustar {l.cliente}</h2>
          <p className="muted" style={{ margin: 0 }}>{l.plano} · {brl(l.valor)} ({CICLO[l.ciclo] ?? l.ciclo}) desde {nomeMes(l.desde)}, há {l.meses} meses
            {l.avisadoEm ? ` · avisado em ${dataBR(l.avisadoEm)}` : ""}</p>
        </div>
        <Link className="btn sec" href={fechar}>Fechar</Link>
      </div>

      <form action="/analises/reajuste" className="linha" style={{ marginBottom: 12 }}>
        <input type="hidden" name="a" value={l.assinatura_id} />
        <label>Valor novo (R$)<input name="v" defaultValue={reais(novo)} inputMode="decimal" style={{ width: 120 }} /></label>
        <CampoMes rotulo="A partir de" name="m" defaultValue={aplicarEm} />
        <button className="sec" type="submit">Atualizar mensagem</button>
        <span className="muted">{pct >= 0 ? "+" : ""}{pct.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% · {pct >= 0 ? "+" : "−"}{brl(Math.abs(novo - l.valor))} por {l.ciclo === "mensal" ? "mês" : l.ciclo === "anual" ? "ano" : "trimestre"}</span>
      </form>

      <PedidoTexto key={texto} inicial={texto} telefone={telefoneWhatsApp(l.telefone)} zap={sistemaZapflow(getDb()) ? { origem: "reajustes", nome: l.cliente, clienteId: l.cliente_id } : null} />

      {editar && (<>
        <div className="barra" style={{ marginTop: 14, marginBottom: 0, alignItems: "flex-end" }}>
          <form action={registrarAvisoReajuste} className="linha">
            <input type="hidden" name="assinatura_id" value={l.assinatura_id} /><input type="hidden" name="valor" value={reais(novo)} /><input type="hidden" name="voltar" value={voltar} />
            <button className="sec" type="submit">Registrar que avisei</button>
          </form>
          <form action={aplicarReajusteAcao} className="linha">
            <input type="hidden" name="assinatura_id" value={l.assinatura_id} /><input type="hidden" name="valor" value={reais(novo)} />
            <input type="hidden" name="aplicar_em" value={aplicarEm} /><input type="hidden" name="voltar" value={voltar} />
            <span className="muted">{l.externo ? "Vem do site: mude o valor no admin do site; aqui fica registrado." : `Faturas de ${nomeMes(aplicarEm)} em diante saem com o valor novo.`}</span>
            <button type="submit">{l.externo ? "Registrar reajuste" : `Aplicar ${brl(novo)} a partir de ${nomeMes(aplicarEm)}`}</button>
          </form>
        </div>
        <details style={{ marginTop: 12 }}>
          <summary className="muted">Adiar este reajuste</summary>
          <form action={adiarReajusteAcao} className="linha" style={{ marginTop: 8 }}>
            <input type="hidden" name="assinatura_id" value={l.assinatura_id} /><input type="hidden" name="voltar" value={voltar} />
            <CampoMes rotulo="Até" name="ate" defaultValue={somarMeses(hojeISO.slice(0, 7), 3)} />
            <label style={{ flex: 1, minWidth: 220 }}>Motivo (opcional)<input name="motivo" placeholder="Ex.: cliente pediu para conversar em março" /></label>
            <button className="sec" type="submit">Adiar</button>
          </form>
        </details>
      </>)}
    </div>
  );
}

function Historico({ editar, equipe }: { editar: boolean; equipe: boolean }) {
  const h = historico(getDb());
  if (!h.length) return <p className="muted" style={{ margin: 0 }}>Nenhum reajuste registrado ainda.</p>;
  return (
    <div className="tabela"><table>
      <thead><tr><th>Quando</th><th>Cliente</th><th>Plano</th><th className="num">De</th><th className="num">Para</th><th>A partir de</th>{equipe && <th>Quem</th>}<th></th></tr></thead>
      <tbody>
        {h.map((r) => (
          <tr key={r.id}>
            <td>{dataBR(r.criado_em)}</td>
            <td>{r.cliente}</td>
            <td>{r.plano}{r.externo_id && <div className="muted">valor mudado no site</div>}</td>
            <td className="num">{brl(r.valor_anterior)}</td>
            <td className="num">{brl(r.valor_novo)}<div className="muted">+{(((r.valor_novo - r.valor_anterior) / r.valor_anterior) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%</div></td>
            <td>{nomeMes(r.aplicar_em)}</td>
            {equipe && <td className="muted">{r.usuario_nome ?? "—"}</td>}
            <td>{editar && <form action={desfazerReajusteAcao}><input type="hidden" name="id" value={r.id} /><BotaoConfirmar rotulo="Desfazer" classe="mini sec" titulo="Desfazer reajuste" confirmar="Desfazer reajuste"
              texto={<>A assinatura <strong>{r.plano}</strong> de {r.cliente} volta para {brl(r.valor_anterior)}. Faturas pendentes desde {nomeMes(r.aplicar_em)} voltam ao valor antigo; as pagas não mudam.</>} /></form>}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}
