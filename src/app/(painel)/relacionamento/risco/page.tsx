import Link from "next/link";
import { sistemaZapflow } from "@/lib/fechados";
import { exigirLogin } from "@/lib/auth";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { getDb } from "@/lib/db";
import { avaliarRisco, buscarAtividade, historicoConversas, mensagemContato, type ClienteRisco, type Sinal } from "@/lib/risco";
import { pode } from "@/lib/usuarios";
import { brl, dataBR, hoje, plural } from "@/lib/util";
import { Ajuda, Aviso, Kpi } from "@/components/ui";
import { PedidoTexto } from "@/components/documentos";
import { registrarConversaRisco, tudoCertoRisco, voltarParaListaRisco } from "../../acoes-risco";

type SP = Promise<{ ver?: string; c?: string; msg?: string }>;
const VER: [string, string][] = [["", "Em risco"], ["ok", "Marcados como tudo certo"], ["todos", "Todos os clientes"]];
const NIVEL: Record<string, [string, string]> = { alto: ["bad", "risco alto"], medio: ["warn", "atenção"], baixo: ["ok", "tranquilo"] };
const TIPO: Record<Sinal["tipo"], string> = { pagamento: "$", documentos: "▤", conversa: "✆", plano: "◆", satisfacao: "★" };
const LINK: Record<Sinal["tipo"], (id: number) => string> = {
  pagamento: () => "/cobranca?filtro=atraso", documentos: () => "/documentos", conversa: (id) => `/clientes?id=${id}`, plano: (id) => `/clientes?id=${id}`, satisfacao: () => "/relacionamento/satisfacao",
};

const COMO_SOMA = "Atraso agora: 20 (35 se passa de 30 dias). Pagou atrasado 2+ vezes em 6 meses: 15 a 25. Cobrado 2+ vezes sem pagar: 10. " +
  "Documentos que não chegaram: 10 ou 20. Cancelou um plano em 90 dias: 25; suspenso: 20; valor reduzido em 6 meses: 15. " +
  "Sem escrever no WhatsApp há 60+ dias: 15 (20 depois de 120); 3+ mensagens sem resposta: 10. Risco alto a partir de 40; atenção a partir de 20.";

/**
 * Clientes em risco: quem mostra sinais de que pode sair (atraso, documentos que não chegam, silêncio no WhatsApp,
 * plano reduzido ou cancelado). Só sugere: você decide falar com o cliente, e registra a conversa.
 */
export default async function Risco({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "cadastros.editar");
  const sp = await searchParams;
  const ver = sp.ver ?? "";
  const db = getDb();
  const d = hoje();
  const atv = await buscarAtividade(db);
  const todos = avaliarRisco(db, d, atv.dados);
  const emRisco = todos.filter((c) => c.nivel !== "baixo" && !c.tudoCertoAte);
  const lista = ver === "todos" ? todos : ver === "ok" ? todos.filter((c) => c.tudoCertoAte) : emRisco;
  const altos = emRisco.filter((c) => c.nivel === "alto");
  const sel = sp.c ? todos.find((c) => String(c.id) === sp.c) : undefined;
  const qs = (k: Record<string, string | undefined>) => {
    const p = new URLSearchParams(ver ? { ver } : {});
    for (const [a, b] of Object.entries(k)) b ? p.set(a, b) : p.delete(a);
    const s = p.toString();
    return `/relacionamento/risco${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <p className="sub">
        Quem mostra sinais de que pode sair: atraso, documentos que não chegam, silêncio no WhatsApp, plano reduzido ou cancelado.
      </p>
      <Aviso msg={sp.msg} />

      <div className="grid kpis">
        <Kpi rot="Risco alto" val={String(altos.length)} det={`${brl(altos.reduce((t, c) => t + c.mensal, 0))}/mês em honorários`} tom={altos.length ? "neg" : undefined} />
        <Kpi rot="Pedem atenção" val={String(emRisco.length - altos.length)} det={`${brl(emRisco.filter((c) => c.nivel === "medio").reduce((t, c) => t + c.mensal, 0))}/mês`} />
        <Kpi rot="Receita em risco" val={brl(emRisco.reduce((t, c) => t + c.mensal, 0))} det={(() => { const tot = todos.reduce((t, c) => t + c.mensal, 0); return `${tot ? Math.round((emRisco.reduce((t, c) => t + c.mensal, 0) / tot) * 100) : 0}% dos honorários`; })()} tom={emRisco.length ? "neg" : undefined} />
        <Kpi rot="Conversa no WhatsApp" val={atv.dados ? "analisada" : "indisponível"} det={atv.dados ? "pelo ZapFlow" : atv.erro ? "ZapFlow não respondeu" : "ZapFlow não conectado"} />
      </div>
      {atv.erro && <div className="aviso erro">Não foi possível ler as conversas no ZapFlow: {atv.erro}. Os outros sinais continuam valendo.</div>}

      {sel && <Painel c={sel} editar={editar} voltar={qs({ c: sp.c })} fechar={qs({ c: undefined })} hojeISO={d} />}

      <div className="abas">
        {VER.map(([k, r]) => <Link key={k} className={ver === k ? "ativa" : ""} href={k ? `/relacionamento/risco?ver=${k}` : "/relacionamento/risco"}>{r}</Link>)}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <p className="muted" style={{ margin: "0 0 8px" }}>Cada sinal soma pontos; o nível vem do total. <Ajuda rotulo="Como os pontos são somados" texto={COMO_SOMA} /></p>
        {lista.length === 0 ? <p className="muted" style={{ margin: 0 }}>{ver === "" ? "Nenhum cliente com sinal de risco agora." : "Nada aqui."}</p> : (
          <div className="tabela"><table>
            <thead><tr><th>Cliente</th><th className="num">Honorário/mês</th><th>Nível</th><th>Sinais</th><th>Última conversa</th><th></th></tr></thead>
            <tbody>
              {lista.map((c) => (
                <tr key={c.id} style={c.id === sel?.id ? { background: "var(--primary-weak)" } : undefined}>
                  <td style={{ minWidth: 160 }}><Link href={`/clientes?id=${c.id}`}>{c.nome}</Link></td>
                  <td className="num">{brl(c.mensal)}</td>
                  <td><span className={`tag ${NIVEL[c.nivel][0]}`}>{NIVEL[c.nivel][1]}</span><div className="muted">{plural(c.pontos, "ponto")}</div>
                    {c.tudoCertoAte && <div className="muted">tudo certo até {dataBR(c.tudoCertoAte)}</div>}</td>
                  <td>{c.sinais.length ? c.sinais.map((s) => (
                    <div key={s.texto} style={{ padding: "2px 0" }}><span className="muted" style={{ display: "inline-block", width: 16 }}>{TIPO[s.tipo]}</span>
                      <Link href={LINK[s.tipo](c.id)} style={{ color: "inherit" }}>{s.texto}</Link>{"\u00a0"}<span className="pontos">+{s.pontos}</span></div>
                  )) : <span className="muted">nenhum sinal</span>}
                    {!atv.dados && <div className="muted" style={{ padding: "2px 0" }}><span style={{ display: "inline-block", width: 16 }}>{TIPO.conversa}</span>conversa: indisponível — ZapFlow {atv.erro ? "não respondeu" : "não conectado"}</div>}</td>
                  <td className="muted">{c.ultimaConversa ? <>{dataBR(c.ultimaConversa.em)}{c.ultimaConversa.observacao && <div>{c.ultimaConversa.observacao}</div>}</> : "—"}</td>
                  <td><div className="acoes" style={{ justifyContent: "flex-end" }}>
                    {c.tudoCertoAte && editar
                      ? <form action={voltarParaListaRisco}><input type="hidden" name="cliente_id" value={c.id} /><input type="hidden" name="voltar" value={qs({})} /><button className="mini sec" type="submit">Voltar para a lista</button></form>
                      : <Link className="btn mini" href={qs({ c: String(c.id) })}>Falar</Link>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>

    </>
  );
}

function Painel({ c, editar, voltar, fechar, hojeISO }: { c: ClienteRisco; editar: boolean; voltar: string; fechar: string; hojeISO: string }) {
  const hist = historicoConversas(getDb(), c.id);
  const em60 = new Date(Date.parse(hojeISO) + 60 * 86400000).toISOString().slice(0, 10);
  return (
    <div className="card" style={{ marginBottom: 16, borderColor: "rgba(99,102,241,.35)" }}>
      <div className="barra" style={{ marginBottom: 8 }}>
        <div>
          <h2 style={{ marginBottom: 2 }}>Falar com {c.nome}</h2>
          <p className="muted" style={{ margin: 0 }}>{brl(c.mensal)}/mês · {c.sinais.map((s) => s.texto).join(" · ") || "nenhum sinal"}</p>
        </div>
        <Link className="btn sec" href={fechar}>Fechar</Link>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>Uma mensagem de relacionamento (sem falar de cobrança) costuma abrir a conversa. Ajuste o texto ao caso.</p>
      <PedidoTexto inicial={mensagemContato(c)} telefone={telefoneWhatsApp(c.telefone)} zap={sistemaZapflow(getDb()) ? { origem: "risco", nome: c.nome, clienteId: c.id, documento: c.documento } : null} />
      {editar && (
        <div className="grid" style={{ gridTemplateColumns: "1fr 1fr", gap: 16, marginTop: 14 }}>
          <form action={registrarConversaRisco} className="campo" style={{ gap: 8 }}>
            <input type="hidden" name="cliente_id" value={c.id} /><input type="hidden" name="voltar" value={voltar} />
            <label className="campo">O que conversaram (opcional)<input name="observacao" placeholder="Ex.: está apertado, vai pagar dia 20" /></label>
            <div><button className="sec" type="submit">Registrar conversa</button></div>
          </form>
          <form action={tudoCertoRisco} className="campo" style={{ gap: 8 }}>
            <input type="hidden" name="cliente_id" value={c.id} /><input type="hidden" name="voltar" value={voltar} />
            <div className="linha">
              <label>Tudo certo até<input type="date" name="ate" defaultValue={em60} /></label>
              <label style={{ flex: 1 }}>Motivo (opcional)<input name="observacao" placeholder="Ex.: atraso combinado" /></label>
            </div>
            <div><button type="submit">Marcar como tudo certo</button></div>
          </form>
        </div>
      )}
      {hist.length > 0 && (
        <ul className="muted" style={{ margin: "12px 0 0", paddingLeft: 18 }}>
          {hist.map((h) => <li key={h.criado_em + h.tipo}>{dataBR(h.criado_em)} · {h.tipo === "ok" ? `tudo certo até ${dataBR(h.ate)}` : "conversa"}{h.observacao ? `: ${h.observacao}` : ""}</li>)}
        </ul>
      )}
    </div>
  );
}
