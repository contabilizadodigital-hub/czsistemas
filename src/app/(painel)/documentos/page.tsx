import Link from "next/link";
import { sistemaZapflow } from "@/lib/fechados";
import { exigirLogin } from "@/lib/auth";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { todasConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { naAreaOuGeral } from "@/lib/financeiro";
import { listaDoMes, montarPedido, nomeReferencia, pendentesAntesDe, referenciaEm, tiposDocumento, type ClienteDocs, type ItemDoc } from "@/lib/documentos";
import { REGIMES_OBRIG } from "@/lib/obrigacoes";
import { pode, temEquipe } from "@/lib/usuarios";
import { dataBR, mesAtual, nomeMes, somarMeses, vencimentoNoMes, plural } from "@/lib/util";
import { BotaoJanela } from "@/components/acoes";
import { Ajuda, Aviso, Kpi, SeletorMes } from "@/components/ui";
import { PedidoTexto } from "@/components/documentos";
import { AbaArquivos } from "./arquivos";
import {
  gerarListaDocumentos, recebiTudo, registrarPedidoDocs, salvarConfigDocumentos, salvarDocumentosCliente, salvarTipoDocumento, statusDocumento,
} from "../acoes-documentos";

type SP = Promise<{ mes?: string; aba?: string; ver?: string; c?: string; msg?: string }>;
const ABAS: [string, string][] = [["", "Lista do mês"], ["arquivos", "Arquivos recebidos"], ["clientes", "Por cliente"], ["tipos", "O que pedir"]];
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
  const naFila = (db.prepare(`SELECT COUNT(*) AS n FROM arquivos_recebidos WHERE status = 'conferir'`).get() as { n: number }).n;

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
          </p>
        </div>
        <SeletorMes caminho="/documentos" competencia={mes} nome="mes" rotulo="Mês do pedido" manter={{ aba, ver }} />
      </div>
      <Aviso msg={sp.msg} />

      <div className="abas">
        {ABAS.map(([k, r]) => <Link key={k} className={aba === k ? "ativa" : ""} href={k ? `/documentos?mes=${mes}&aba=${k}` : `/documentos?mes=${mes}`}>{r}{k === "arquivos" && naFila ? ` (${naFila})` : ""}</Link>)}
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

        {sel && <Pedido c={sel} mes={mes} prazoDia={cfg.documentos_prazo_dia} modelo={cfg.documentos_modelo} editar={editar} voltar={aqui} fechar={qs({ c: undefined })} />}

        <div className="barra" style={{ marginBottom: 12 }}>
        <div className="abas" style={{ margin: 0 }}>
          {VER.map(([k, r]) => <Link key={k} className={ver === k ? "ativa" : ""} href={qs({ ver: k || undefined, c: undefined })}>{r}</Link>)}
        </div>
          {editar && <form action={gerarListaDocumentos}>
            <input type="hidden" name="mes" value={mes} />
            <button type="submit" className={todos.length ? "sec" : ""} title="Só acrescenta clientes ou documentos marcados depois; o que já foi recebido não muda.">{todos.length ? "Atualizar a lista" : `Gerar lista de ${nomeMes(mes)}`}</button>
          </form>}
        </div>

        <div className="card" style={{ marginBottom: 16 }}>
          {lista.length === 0 ? <p className="muted" style={{ margin: 0 }}>{todos.length ? "Nada com esse filtro." : "Marque os documentos de cada cliente em Por cliente e gere a lista do mês."}</p> : (
            <div className="tabela"><table>
              <thead><tr><th>Cliente</th><th>Documentos</th><th>Pedido</th><th></th></tr></thead>
              <tbody>
                {lista.map((c) => (
                  <tr key={c.cliente_id} style={c.cliente_id === sel?.cliente_id ? { background: "var(--primary-weak)" } : undefined}>
                    <td style={{ minWidth: 170 }}><Link href={`/clientes?id=${c.cliente_id}`}>{c.nome}</Link>
                      <div className="muted">{c.pendentes ? `${c.pendentes} de ${plural(c.itens.length, "pendente")}` : "tudo recebido"}</div></td>
                    <td>{c.itens.map((i) => <Item key={i.id} i={i} editar={editar} voltar={aqui} equipe={equipe} />)}</td>
                    <td className="muted" style={{ whiteSpace: "nowrap" }}>{c.pedidos ? <>{c.pedidos}× · último {dataBR(c.ultimoPedido)}</> : c.pendentes ? <span className="neg">não pedido</span> : "—"}</td>
                    <td><div className="acoes" style={{ justifyContent: "flex-end" }}>
                      {c.pendentes > 0 && <Link className="btn mini" href={qs({ c: String(c.cliente_id) })}>Pedir</Link>}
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

      {aba === "arquivos" && <AbaArquivos editar={editar} mes={mes} />}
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
          <p className="muted" style={{ margin: 0 }}>{plural(c.pendentes, "pendente")}{c.pedidos ? ` · já pedido ${c.pedidos}× (último em ${dataBR(c.ultimoPedido)})` : " · ainda não pedido"}</p>
        </div>
        <Link className="btn sec" href={fechar}>Fechar</Link>
      </div>
      <PedidoTexto key={texto} inicial={texto} telefone={telefoneWhatsApp(c.telefone)} zap={sistemaZapflow(getDb()) ? { origem: "documentos", nome: c.nome, clienteId: c.cliente_id, documento: c.documento } : null} />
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
  const linhas = clientes.map((c) => ({ ...c, marcados: ts.filter((t) => tem.has(`${c.id}:${t.id}`)) })).sort((a, b) => Number(a.marcados.length > 0) - Number(b.marcados.length > 0));
  return (
    <div className="card">
      <div className="tabela"><table>
        <thead><tr><th>Cliente</th><th>Regime</th><th>O que ele precisa mandar</th><th></th></tr></thead>
        <tbody>
          {linhas.length === 0 && <tr><td colSpan={4} className="muted">Nenhum cliente ativo.</td></tr>}
          {linhas.map((c) => (
            <tr key={c.id} id={`c${c.id}`}>
              <td>{c.nome}</td>
              <td>{c.regime ? REGIMES_OBRIG[c.regime] ?? c.regime : <span className="tag warn">falta</span>}</td>
              <td>{c.marcados.length ? <span className="etiquetas">{c.marcados.map((t) => <span key={t.id} className="etiqueta" title={t.detalhe ?? undefined}>{t.nome}</span>)}</span> : <span className="muted">nada marcado</span>}</td>
              <td className="col-acao">{editar && (
                <BotaoJanela rotulo={c.marcados.length ? "Editar" : "Definir"} classe={c.marcados.length ? "mini sec" : "mini"} titulo={c.nome}>
                  <form action={salvarDocumentosCliente}>
                    <input type="hidden" name="cliente_id" value={c.id} />
                    <label className="campo">Regime<select name="regime" defaultValue={c.regime ?? ""}>
                      <option value="">—</option>{Object.entries(REGIMES_OBRIG).map(([k, r]) => <option key={k} value={k}>{r}</option>)}
                    </select></label>
                    <div className="marcas">{ts.map((t) => (
                      <label key={t.id} className="check"><input type="checkbox" name="tipo" value={t.id} defaultChecked={tem.has(`${c.id}:${t.id}`)} /> {t.nome}</label>
                    ))}</div>
                    <div className="acoes janela-pe">
                      <button className="sec" type="submit" name="acao" value="sugerir" title="Troca as marcações pelos documentos comuns do regime escolhido">Marcar os do regime</button>
                      <button type="submit" name="acao" value="salvar">Salvar</button>
                    </div>
                  </form>
                </BotaoJanela>)}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </div>
  );
}

const MESES_ABREV = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function AbaTipos({ editar, mes }: { editar: boolean; mes: string }) {
  const ts = tiposDocumento(getDb());
  const formulario = (t: Partial<(typeof ts)[number]>) => (
    <form action={salvarTipoDocumento}>
      {t.id && <input type="hidden" name="id" value={t.id} />}
      <label className="campo">Documento<input name="nome" defaultValue={t.nome ?? ""} required /></label>
      <label className="campo">Explicação que vai na mensagem<input name="detalhe" defaultValue={t.detalhe ?? ""} /></label>
      <div className="linha campos">
        <label>Quando pedir<select name="periodicidade" defaultValue={t.periodicidade ?? "mensal"}><option value="mensal">Todo mês</option><option value="anual">Uma vez por ano</option></select></label>
        <label>Mês (só anual)<select name="mes_tipo" defaultValue={String(t.mes ?? 1)}>{MESES_ABREV.map((m, k) => <option key={m} value={k + 1}>{m}</option>)}</select></label>
      </div>
      <fieldset className="marcas"><legend>Regimes em que é comum</legend>{Object.entries(REGIMES_OBRIG).map(([k, r]) => (
        <label key={k} className="check"><input type="checkbox" name="regimes" value={k} defaultChecked={(t.regimes ?? "").split(",").includes(k)} /> {r}</label>
      ))}</fieldset>
      <div className="acoes janela-pe">
        {t.id ? <label className="check"><input type="checkbox" name="ativo" value="1" defaultChecked={t.ativo === 1} /> Em uso</label> : null}
        <button type="submit">{t.id ? "Salvar" : "Adicionar"}</button>
      </div>
    </form>
  );
  return (
    <div className="card">
      <div className="barra" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Documentos que você pede <Ajuda texto="Todo mês: pede no mês seguinte ao dos documentos (em dezembro, os de novembro). Uma vez por ano: pede no mês escolhido, referente ao ano anterior." /></h2>
        {editar && <BotaoJanela rotulo="+ Novo documento" titulo="Novo documento" classe="sec">{formulario({})}</BotaoJanela>}
      </div>
      <div className="tabela"><table>
        <thead><tr><th>Documento</th><th>Quando</th><th>Regimes</th><th>Em {nomeMes(mes)}</th><th></th></tr></thead>
        <tbody>
          {ts.map((t) => {
            const ref = referenciaEm(t, mes);
            return (
              <tr key={t.id} className={t.ativo ? "" : "apagada"}>
                <td>{t.nome}{!t.ativo && <> <span className="tag inativo">fora de uso</span></>}{t.detalhe && <div className="muted">{t.detalhe}</div>}</td>
                <td>{t.periodicidade === "anual" ? `uma vez por ano, em ${MESES_ABREV[(t.mes ?? 1) - 1]}` : "todo mês"}</td>
                <td><span className="etiquetas">{(t.regimes ?? "").split(",").filter(Boolean).map((r) => <span key={r} className="etiqueta">{REGIMES_OBRIG[r.trim()] ?? r}</span>)}</span></td>
                <td className="muted">{ref ? `pede ${/^\d{4}$/.test(ref) ? ref : nomeMes(ref)}` : "—"}</td>
                <td className="col-acao">{editar && <BotaoJanela rotulo="Editar" titulo={t.nome}>{formulario(t)}</BotaoJanela>}</td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
    </div>
  );
}
