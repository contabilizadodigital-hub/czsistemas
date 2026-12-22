import Link from "next/link";
import { MenuMais } from "@/components/acoes";
import { Ajuda } from "@/components/ui";
import { getDb } from "@/lib/db";
import { DIAS_TRAVADO, DIAS_TRAVADO_GRAVE, ETAPAS, fechamentoDoMes, type EstadoEtapa, type LinhaFechamento } from "@/lib/fechamento";
import { dataBR, hoje, nomeMes, somarMeses, plural } from "@/lib/util";
import { etapaFechamentoAcao } from "../acoes-obrigacoes";

const nomeEtapa = (k: string) => ETAPAS.find((e) => e.k === k)?.nome ?? k;

/**
 * Obrigações › Fechamento: uma linha por cliente com as etapas do mês, onde travou e há quantos dias.
 * Lançado/apurado vêm do Cz (ou marcados à mão); o resto sai do que a Central já sabe. Abre nos travados.
 */
export function AbaFechamento({ editar, mes, ver }: { editar: boolean; mes: string; ver?: string }) {
  const db = getDb();
  const comp = somarMeses(mes, -1);
  const todas = fechamentoDoMes(db, mes, hoje());
  const travados = todas.filter((l) => l.travado);
  const todos = ver === "todos";
  const lista = todos ? todas : travados;
  const aqui = `/obrigacoes?mes=${mes}&aba=fechamento${todos ? "&ver=todos" : ""}`;
  const feitos = todas.filter((l) => !l.atual).length;

  return (
    <div className="card">
      <div className="barra" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Competência {nomeMes(comp)} <Ajuda texto={`Etapas: documentos recebidos → lançado → apurado → guias geradas → guias enviadas → concluído. Lançado e apurado vêm do Cz (ou marque no ⋯). Guias e obrigações vêm das abas Guias e Lista. Travado = parado há ${DIAS_TRAVADO} dias ou mais (amarelo); vermelho a partir de ${DIAS_TRAVADO_GRAVE}. Cinza tracejado = não se aplica (ex.: cliente só com itens anuais não tem lançado/apurado no mês). Etapa feita mais à frente conta as de trás como feitas.`} /></h2>
        <div className="abas" style={{ margin: 0 }}>
          <Link className={!todos ? "ativa" : ""} href={`/obrigacoes?mes=${mes}&aba=fechamento`}>Travados ({travados.length})</Link>
          <Link className={todos ? "ativa" : ""} href={`/obrigacoes?mes=${mes}&aba=fechamento&ver=todos`}>Todos ({todas.length}) · {plural(feitos, "concluído")}</Link>
        </div>
      </div>
      {lista.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>{todas.length === 0
          ? `Nenhum cliente com tarefas ou documentos em ${nomeMes(mes)}. Gere as tarefas na aba Lista e a lista de documentos em Documentos.`
          : "Nenhum cliente travado. 👍"}</p>
      ) : (
        <div className="tabela"><table>
          <thead><tr><th>Cliente</th><th>Etapas</th><th>Onde está</th><th className="num">Parado há</th>{editar && <th />}</tr></thead>
          <tbody>{lista.map((l) => <Linha key={l.cliente_id} l={l} editar={editar} comp={comp} aqui={aqui} mes={mes} />)}</tbody>
        </table></div>
      )}
    </div>
  );
}

function Linha({ l, editar, comp, aqui, mes }: { l: LinhaFechamento; editar: boolean; comp: string; aqui: string; mes: string }) {
  const atual = l.etapas.find((e) => e.k === l.atual);
  const marcar = (e: EstadoEtapa) => (
    <form action={etapaFechamentoAcao} key={e.k}>
      <input type="hidden" name="cliente_id" value={l.cliente_id} /><input type="hidden" name="competencia" value={comp} />
      <input type="hidden" name="etapa" value={e.k} /><input type="hidden" name="voltar" value={aqui} />
      {e.manual && <input type="hidden" name="desfazer" value="1" />}
      <button type="submit">{e.manual ? `Desmarcar “${nomeEtapa(e.k).toLowerCase()}”` : `Marcar ${nomeEtapa(e.k).toLowerCase()}`}</button>
    </form>
  );
  const manuais = l.etapas.filter((e) => (e.k === "lancado" || e.k === "apurado") && (e.estado === "falta" || e.manual));
  return (
    <tr>
      <td><Link href={`/clientes?id=${l.cliente_id}`}>{l.cliente}</Link></td>
      <td><div className="etapas">{l.etapas.map((e) => (
        <span key={e.k} className={`etapa ${e.estado === "feito" ? "ok" : e.k === l.atual ? (l.grave ? "bad" : l.travado ? "warn" : "info") : e.estado}`}
          title={`${nomeEtapa(e.k)}: ${e.estado === "feito" ? `feito${e.em ? ` em ${dataBR(e.em)}` : ""}${e.manual ? " (marcado à mão)" : ""}` : e.estado === "na" ? "não se aplica" : "falta"}${e.detalhe ? ` · ${e.detalhe}` : ""}`}>
          {e.estado === "feito" ? "✓" : e.estado === "na" ? "–" : "•"}<span className="so-leitor"> {nomeEtapa(e.k)}</span>
        </span>))}
      </div></td>
      <td>{atual ? <><strong>{nomeEtapa(atual.k)}</strong>{atual.detalhe && <div className="muted" style={{ fontSize: 13 }}>{atual.detalhe}</div>}</>
        : <span className="tag ok">Concluído</span>}</td>
      <td className="num">{l.atual ? <span className={`tag ${l.grave ? "bad" : l.travado ? "warn" : "info"}`}>{plural(l.dias, "dia")}</span> : "—"}</td>
      {editar && <td><MenuMais>
        {manuais.map(marcar)}
        {manuais.length > 0 && <hr />}
        <Link href={`/documentos?mes=${mes}`}>Documentos do mês</Link>
        <Link href={`/obrigacoes?mes=${mes}&aba=lista&ver=todas`}>Tarefas do mês</Link>
        <Link href={`/obrigacoes?mes=${mes}&aba=guias`}>Guias do mês</Link>
      </MenuMais></td>}
    </tr>
  );
}
