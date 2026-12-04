import Link from "next/link";
import { CampoMes } from "@/components/campos";
import { exigirLogin } from "@/lib/auth";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { todasConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { naAreaOuGeral } from "@/lib/financeiro";
import { listaDoMes, montarPedido, nomeReferencia, pendentesAntesDe, referenciaEm, tiposDocumento, type ClienteDocs, type ItemDoc } from "@/lib/documentos";
import { REGIMES_OBRIG } from "@/lib/obrigacoes";
import { pode, temEquipe } from "@/lib/usuarios";
import { dataBR, mesAtual, nomeMes, somarMeses, vencimentoNoMes } from "@/lib/util";
import { Aviso, Kpi } from "@/components/ui";
import { PedidoTexto } from "@/components/documentos";
import {
  gerarListaDocumentos, recebiTudo, registrarPedidoDocs, salvarConfigDocumentos, salvarDocumentosCliente, salvarTipoDocumento, statusDocumento,
} from "../acoes-documentos";

type SP = Promise<{ mes?: string; aba?: string; ver?: string; c?: string; msg?: string }>;
const ABAS: [string, string][] = [["", "Lista do mês"], ["clientes", "Clientes"], ["tipos", "Documentos"]];
const VER: [string, string][] = [["", "Com pendência"], ["sem_pedido", "Ainda não pedidos"], ["completos", "Completos"], ["todos", "Todos"]];
const CANAIS: [string, string][] = [["whatsapp", "WhatsApp"], ["telefone", "Ligação"], ["email", "E-mail"], ["pessoalmente", "Pessoalmente"]];

/**
 * Pendências de documentos: o que cada cliente precisa mandar no mês. Tudo manual: a Central monta a lista
 * e a mensagem; você envia pelo WhatsApp, registra o pedido e marca o que chegou.
 */
export default async function Documentos({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("obrigacoes.ver");
  const editar = pode(u, "obrigacoes.editar");
  const sp = await searchParams;
  const mes = /^\d{4}-\d{2}$/.test(sp.mes ?? "") ? sp.mes! : mesAtual();
  const aba = sp.aba ?? "";
  const ver = sp.ver ?? "";
  const db = getDb();
  const cfg = todasConfig(db);
  const equipe = temEquipe(db);
  const prazo = vencimentoNoMes(mes, cfg.documentos_prazo_dia);

  const todos = listaDoMes(db, mes);
  const lista = todos.filter((c) => ver === "todos" || (ver === "completos" ? c.pendentes === 0 : ver === "sem_pedido" ? c.pendentes > 0 && c.pedidos === 0 : c.pendentes > 0));
  const itens = todos.flatMap((c) => c.itens);
  const recebidos = itens.filter((i) => i.status !== "pendente").length;
  const antigas = pendentesAntesDe(db, mes);
  const sel = sp.c ? todos.find((c) => String(c.cliente_id) === sp.c) : undefined;

  const qs = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams({ mes, ...(aba ? { aba } : {}), ...(ver ? { ver } : {}) });
    for (const [k, v] of Object.entries(extra)) v ? p.set(k, v) : p.delete(k);
    return `/documentos?${p}`;
  };
  const aqui = qs({ c: sp.c });

  return (
    <>
      <div className="barra">
        <div>
          <h1>Documentos dos clientes</h1>
          <p className="sub" style={{ margin: 0 }}>
            O que pedir em {nomeMes(mes)} (documentos de {nomeReferencia(somarMeses(mes, -1))}), com prazo até {dataBR(prazo)}.
            Nada é enviado sozinho: você revisa a mensagem, envia e marca o que chegou.
          </p>
        </div>
        <div className="acoes">
          <Link className="btn sec" href={qs({ mes: somarMeses(mes, -1), c: undefined })}>← {nomeMes(somarMeses(mes, -1))}</Link>
          <form className="linha" action="/documentos">
            {aba && <input type="hidden" name="aba" value={aba} />}
            <CampoMes rotulo="Mês do pedido" name="mes" defaultValue={mes} />
            <button className="sec" type="submit">Ver</button>
          </form>
          <Link className="btn sec" href={qs({ mes: somarMeses(mes, 1), c: undefined })}>{nomeMes(somarMeses(mes, 1))} →</Link>
        </div>
      </div>
      <Aviso msg={sp.msg} />

      <div className="abas">
        {ABAS.map(([k, r]) => <Link key={k} className={aba === k ? "ativa" : ""} href={k ? `/documentos?mes=${mes}&aba=${k}` : `/documentos?mes=${mes}`}>{r}</Link>)}
      </div>

      {aba === "" && (<>
        <div className="grid kpis">
          <Kpi rot="Clientes com pendência" val={String(todos.filter((c) => c.pendentes > 0).length)} det={`de ${todos.length} na lista do mês`} />
          <Kpi rot="Documentos pendentes" val={String(itens.length - recebidos)} det={itens.length ? `${Math.round((recebidos / itens.length) * 100)}% recebido` : "—"} />
          <Kpi rot="Ainda não pedidos" val={String(todos.filter((c) => c.pendentes > 0 && c.pedidos === 0).length)} det="ninguém registrou o pedido" />
          {antigas > 0
            ? <Kpi rot="Pendentes de meses anteriores" val={String(antigas)} tom="neg" det="volte aos meses anteriores para ver" />
            : <Kpi rot="Prazo do mês" val={dataBR(prazo).slice(0, 5)} det="muda em “Mensagem e prazo”, abaixo" />}
        </div>

        {editar && (
          <div className="card" style={{ marginBottom: 16 }}>
            <form action={gerarListaDocumentos} className="barra" style={{ marginBottom: 0 }}>
              <input type="hidden" name="mes" value={mes} />
              <span className="muted">
                {todos.length ? "Gerar de novo só acrescenta clientes ou documentos marcados depois; o que já foi recebido não muda." : "A lista deste mês ainda não foi gerada."}
              </span>
              <button type="submit">Gerar lista de {nomeMes(mes)}</button>
            </form>
          </div>
        )}

        {sel && <Pedido c={sel} mes={mes} prazoDia={cfg.documentos_prazo_dia} modelo={cfg.documentos_modelo} editar={editar} voltar={aqui} fechar={qs({ c: undefined })} />}

        <div className="abas" style={{ marginBottom: 12 }}>
          {VER.map(([k, r]) => <Link key={k} className={ver === k ? "ativa" : ""} href={qs({ ver: k || undefined, c: undefined })}>{r}</Link>)}
        </div>

        <div className="card" style={{ marginBottom: 16 }}>
          {lista.length === 0 ? <p className="muted" style={{ margin: 0 }}>{todos.length ? "Nada com esse filtro." : "Marque os documentos de cada cliente na aba Clientes e gere a lista do mês."}</p> : (
            <div className="tabela"><table>
              <thead><tr><th>Cliente</th><th>Documentos</th><th>Pedido</th><th></th></tr></thead>
              <tbody>
                {lista.map((c) => (
                  <tr key={c.cliente_id} style={c.cliente_id === sel?.cliente_id ? { background: "var(--primary-weak)" } : undefined}>
                    <td style={{ minWidth: 170 }}><Link href={`/clientes?id=${c.cliente_id}`}>{c.nome}</Link>
                      <div className="muted">{c.pendentes ? `${c.pendentes} de ${c.itens.length} pendente(s)` : "tudo recebido"}</div></td>
                    <td>{c.itens.map((i) => <Item key={i.id} i={i} editar={editar} voltar={aqui} equipe={equipe} />)}</td>
                    <td className="muted" style={{ whiteSpace: "nowrap" }}>{c.pedidos ? <>{c.pedidos}× · último {dataBR(c.ultimoPedido)}</> : c.pendentes ? <span className="neg">não pedido</span> : "—"}</td>
                    <td><div className="acoes" style={{ justifyContent: "flex-end" }}>
                      {c.pendentes > 0 && <Link className="btn" style={{ padding: "5px 11px", fontSize: 11 }} href={qs({ c: String(c.cliente_id) })}>Pedir</Link>}
                      {editar && c.pendentes > 0 && (
                        <form action={recebiTudo}>
                          <input type="hidden" name="cliente_id" value={c.cliente_id} /><input type="hidden" name="mes" value={mes} /><input type="hidden" name="voltar" value={aqui} />
                          <button className="mini sec" type="submit">Recebi tudo</button>
                        </form>
                      )}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>

        {editar && (
          <details className="card">
            <summary><strong>Mensagem e prazo</strong></summary>
            <form action={salvarConfigDocumentos} className="campo" style={{ gap: 10, marginTop: 12 }}>
              <input type="hidden" name="voltar" value={aqui} />
              <label className="campo" style={{ maxWidth: 260 }}>Prazo: até o dia (do mês do pedido)
                <input type="number" name="prazo_dia" min={1} max={28} defaultValue={cfg.documentos_prazo_dia} /></label>
              <label className="campo">Mensagem
                <textarea name="modelo" rows={6} defaultValue={cfg.documentos_modelo} style={{ width: "100%" }} /></label>
              <p className="muted" style={{ margin: 0 }}>Campos: {"{nome}"} (primeiro nome se for CPF), {"{referencia}"} (mês dos documentos), {"{prazo}"} e {"{lista}"} (só o que ainda falta).</p>
              <div><button type="submit">Salvar</button></div>
            </form>
          </details>
        )}
      </>)}

      {aba === "clientes" && <AbaClientes editar={editar} />}
      {aba === "tipos" && <AbaTipos editar={editar} mes={mes} />}
    </>
  );
}

function Item({ i, editar, voltar, equipe }: { i: ItemDoc; editar: boolean; voltar: string; equipe: boolean }) {
  const botao = (status: string, rotulo: string, classe = "mini sec") => (
    <form action={statusDocumento} style={{ display: "inline" }}>
      <input type="hidden" name="id" value={i.id} /><input type="hidden" name="status" value={status} /><input type="hidden" name="voltar" value={voltar} />
      <button className={classe} type="submit" style={{ padding: "2px 8px" }}>{rotulo}</button>
    </form>
  );
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 0", flexWrap: "wrap" }}>
      <span className={`tag ${i.status === "recebido" ? "ok" : i.status === "dispensado" ? "info" : "warn"}`}>{i.status === "recebido" ? "recebido" : i.status === "dispensado" ? "não precisa" : "pendente"}</span>
      <span title={i.detalhe ?? undefined}>{i.nome}{/^\d{4}$/.test(i.referencia) ? ` (${i.referencia})` : ""}</span>
      {i.status === "recebido" && <span className="muted">{equipe && i.recebido_por ? `${i.recebido_por.split(" ")[0]}, ` : ""}{dataBR(i.recebido_em)}</span>}
      {editar && (i.status === "pendente"
        ? <>{botao("recebido", "Recebi", "mini")}{botao("dispensado", "Não precisa")}</>
        : botao("pendente", "Desfazer"))}
    </div>
  );
}

function Pedido({ c, mes, prazoDia, modelo, editar, voltar, fechar }: { c: ClienteDocs; mes: string; prazoDia: number; modelo: string; editar: boolean; voltar: string; fechar: string }) {
  const texto = montarPedido(modelo, c, mes, prazoDia);
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="barra" style={{ marginBottom: 8 }}>
        <div>
          <h2 style={{ marginBottom: 2 }}>Pedir documentos a {c.nome}</h2>
          <p className="muted" style={{ margin: 0 }}>{c.pendentes} pendente(s){c.pedidos ? ` · já pedido ${c.pedidos}× (último em ${dataBR(c.ultimoPedido)})` : " · ainda não pedido"}</p>
        </div>
        <Link className="btn sec" href={fechar}>Fechar</Link>
      </div>
      <PedidoTexto key={texto} inicial={texto} telefone={telefoneWhatsApp(c.telefone)} />
      {editar && (
        <form action={registrarPedidoDocs} className="linha" style={{ marginTop: 12 }}>
          <input type="hidden" name="cliente_id" value={c.cliente_id} /><input type="hidden" name="mes" value={mes} /><input type="hidden" name="voltar" value={voltar} />
          <label>Pedi por<select name="canal">{CANAIS.map(([k, r]) => <option key={k} value={k}>{r}</option>)}</select></label>
          <button className="sec" type="submit">Registrar pedido</button>
          <span className="muted">Depois de enviar, registre aqui para saber quem já foi avisado.</span>
        </form>
      )}
    </div>
  );
}

function AbaClientes({ editar }: { editar: boolean }) {
  const db = getDb();
  const ts = tiposDocumento(db, true);
  const clientes = db.prepare(`SELECT id, nome, regime FROM clientes WHERE ativo = 1 AND ${naAreaOuGeral("escritorio", "sistema_origem_id")} ORDER BY nome`)
    .all() as { id: number; nome: string; regime: string | null }[];
  const tem = new Set((db.prepare(`SELECT cliente_id || ':' || tipo_id AS k FROM documentos_cliente`).all() as { k: string }[]).map((r) => r.k));
  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>
        Marque o que cada cliente precisa mandar e clique em Salvar. “Marcar os do regime” marca os documentos comuns do regime escolhido
        (veja a aba Documentos); depois é só desmarcar o que não se aplica. Vale para as próximas listas geradas.
      </p>
      <div className="tabela"><table>
        <thead><tr><th>Cliente</th><th>Regime</th>{ts.map((t) => <th key={t.id} title={t.detalhe ?? t.nome} style={{ textAlign: "center", minWidth: 80, whiteSpace: "normal" }}>{t.nome}</th>)}</tr></thead>
        <tbody>
          {clientes.length === 0 && <tr><td colSpan={ts.length + 2} className="muted">Nenhum cliente ativo.</td></tr>}
          {clientes.map((c) => {
            const fid = `dc${c.id}`;
            return (
              <tr key={c.id} id={`c${c.id}`}>
                <td style={{ minWidth: 190 }}>
                  {c.nome}
                  {editar && (
                    <form id={fid} action={salvarDocumentosCliente} className="acoes" style={{ marginTop: 6 }}>
                      <input type="hidden" name="cliente_id" value={c.id} />
                      <button className="mini" type="submit" name="acao" value="salvar">Salvar</button>
                      <button className="mini sec" type="submit" name="acao" value="sugerir" title="Substitui as marcações pelos documentos comuns do regime escolhido">Marcar os do regime</button>
                    </form>
                  )}
                </td>
                <td>
                  <select name="regime" form={fid} defaultValue={c.regime ?? ""} disabled={!editar} aria-label="Regime">
                    <option value="">—</option>{Object.entries(REGIMES_OBRIG).map(([k, r]) => <option key={k} value={k}>{r}</option>)}
                  </select>
                </td>
                {ts.map((t) => (
                  <td key={t.id} style={{ textAlign: "center" }}>
                    <input type="checkbox" name="tipo" value={t.id} form={fid} defaultChecked={tem.has(`${c.id}:${t.id}`)} disabled={!editar} aria-label={`${t.nome} para ${c.nome}`} />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table></div>
    </div>
  );
}

const MESES_ABREV = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function AbaTipos({ editar, mes }: { editar: boolean; mes: string }) {
  const ts = tiposDocumento(getDb());
  const linha = (t: Partial<(typeof ts)[number]>, chave: string) => {
    const fid = `td${chave}`;
    const dis = !editar;
    const ref = t.id ? referenciaEm(t as (typeof ts)[number], mes) : null;
    return (
      <tr key={chave}>
        <td>
          <input name="nome" form={fid} defaultValue={t.nome ?? ""} placeholder="Nome do documento" size={26} disabled={dis} required />
          {editar && (
            <form id={fid} action={salvarTipoDocumento} style={{ marginTop: 6 }}>
              {t.id && <input type="hidden" name="id" value={t.id} />}
              <button className={t.id ? "mini sec" : "mini"} type="submit">{t.id ? "Salvar" : "Adicionar"}</button>
            </form>
          )}
        </td>
        <td><input name="detalhe" form={fid} defaultValue={t.detalhe ?? ""} placeholder="Explicação que vai na mensagem" size={30} disabled={dis} /></td>
        <td><select name="periodicidade" form={fid} defaultValue={t.periodicidade ?? "mensal"} disabled={dis}><option value="mensal">Todo mês</option><option value="anual">Uma vez por ano</option></select></td>
        <td><select name="mes_tipo" form={fid} defaultValue={String(t.mes ?? 1)} disabled={dis} title="Só para “uma vez por ano”: em que mês pedir">
          {MESES_ABREV.map((m, k) => <option key={m} value={k + 1}>{m}</option>)}</select></td>
        <td style={{ whiteSpace: "nowrap" }}>{Object.entries(REGIMES_OBRIG).map(([k, r]) => (
          <label key={k} style={{ marginRight: 6, fontSize: 11 }} title={r}>
            <input type="checkbox" name="regimes" value={k} form={fid} defaultChecked={(t.regimes ?? "").split(",").includes(k)} disabled={dis} /> {k.toUpperCase()}
          </label>
        ))}</td>
        <td>{t.id ? <label style={{ fontSize: 11 }}><input type="checkbox" name="ativo" value="1" form={fid} defaultChecked={t.ativo === 1} disabled={dis} /> ativo</label> : null}</td>
        <td className="muted">{t.id ? (ref ? `sim (${/^\d{4}$/.test(ref) ? ref : nomeMes(ref)})` : "não") : ""}</td>
      </tr>
    );
  };
  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>
        “Todo mês”: pedido no mês seguinte ao dos documentos (em dezembro, pede os de novembro). “Uma vez por ano”: pedido no mês escolhido,
        referente ao ano anterior. Os regimes marcados são os sugeridos em “Marcar os do regime”.
      </p>
      <div className="tabela"><table>
        <thead><tr><th>Documento</th><th>Explicação</th><th>Quando</th><th>Mês (anual)</th><th>Regimes</th><th></th><th>Pede em {nomeMes(mes)}?</th></tr></thead>
        <tbody>
          {ts.map((t) => linha(t, String(t.id)))}
          {editar && linha({}, "novo")}
        </tbody>
      </table></div>
    </div>
  );
}
