import { MenuMais } from "@/components/acoes";
import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { getDb } from "@/lib/db";
import { sistemaZapflow } from "@/lib/fechados";
import { brl, hoje } from "@/lib/util";
import { oportunidades, TIPOS_OPORTUNIDADE, type Oportunidade } from "@/lib/vendas";
import { Ajuda, Aviso } from "@/components/ui";
import { PedidoTexto } from "@/components/documentos";
import { criarOrcamentoAcao, dispensarOportunidadeAcao } from "../../acoes-vendas";

type SP = Promise<{ tipo?: string; o?: string; msg?: string }>;

/** Oportunidades geradas dos dados da Central: motivo, mensagem pronta e as ações Oferecer, Criar orçamento e Dispensar. */
export default async function Sugestoes({ searchParams }: { searchParams: SP }) {
  await exigirLogin("financeiro.ver");
  const sp = await searchParams;
  const db = getDb();
  const todas = oportunidades(db, hoje());
  const tipo = sp.tipo && sp.tipo in TIPOS_OPORTUNIDADE ? (sp.tipo as Oportunidade["tipo"]) : undefined;
  const lista = tipo ? todas.filter((o) => o.tipo === tipo) : todas;
  const sel = sp.o ? todas.find((o) => o.chave === sp.o) : undefined;
  const zap = Boolean(sistemaZapflow(db));
  const link = (k: Record<string, string | undefined>) => {
    const q = new URLSearchParams(tipo ? { tipo } : {});
    for (const [a, b] of Object.entries(k)) b ? q.set(a, b) : q.delete(a);
    return `/oportunidades/sugestoes${q.size ? `?${q}` : ""}`;
  };
  const contagem = (t: Oportunidade["tipo"]) => todas.filter((o) => o.tipo === t).length;

  return (
    <>
      <Aviso msg={sp.msg} />
      <div className="barra" style={{ marginBottom: 12 }}>
        <div className="abas" style={{ margin: 0 }}>
          <Link className={!tipo ? "ativa" : ""} href={link({ tipo: undefined, o: undefined })}>Todas ({todas.length})</Link>
          {(Object.keys(TIPOS_OPORTUNIDADE) as Oportunidade["tipo"][]).filter((t) => contagem(t) > 0).map((t) => (
            <Link key={t} className={tipo === t ? "ativa" : ""} href={link({ tipo: t, o: undefined })}>{TIPOS_OPORTUNIDADE[t]} ({contagem(t)})</Link>
          ))}
        </div>
        <Ajuda texto="Saem dos dados da Central: quem não usa o Minhas Finanças ou o Portal e, de fevereiro a maio, a declaração de IR. As que dependem do faturamento do cliente (MEI perto do limite, troca de regime, primeiro funcionário, Reforma Tributária) precisam dos dados do Sistema Contábil." />
      </div>

      {sel && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="barra"><h2 style={{ margin: 0 }}>{TIPOS_OPORTUNIDADE[sel.tipo]} · {sel.cliente}</h2><Link className="btn sec mini" href={link({ o: undefined })}>Fechar</Link></div>
          <p className="muted" style={{ marginTop: 4 }}>{sel.motivo}</p>
          <PedidoTexto key={sel.chave} inicial={sel.mensagem} telefone={telefoneWhatsApp(sel.telefone)} zap={zap ? { origem: "oportunidades", nome: sel.cliente, clienteId: sel.cliente_id } : null} />
        </div>
      )}

      <div className="card">
        {lista.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhuma oportunidade agora.</p> : (
          <div className="tabela"><table>
            <thead><tr><th>Cliente</th><th>Oportunidade</th><th>Por quê</th><th className="num">Valor</th><th /></tr></thead>
            <tbody>{lista.map((o) => (
              <tr key={o.chave}>
                <td><Link href={`/clientes?id=${o.cliente_id}`}>{o.cliente}</Link></td>
                <td>{TIPOS_OPORTUNIDADE[o.tipo]}</td>
                <td className="muted">{o.motivo}</td>
                <td className="num">{o.valor_centavos ? brl(o.valor_centavos) : <span className="muted">—</span>}</td>
                <td>
                  <div className="acoes" style={{ justifyContent: "flex-end" }}>
                    <Link className="btn mini" href={link({ o: o.chave })}>Oferecer</Link>
                    <MenuMais rotulo={`Mais ações: ${o.cliente}`}>
                      {o.servico_id && (
                        <form action={criarOrcamentoAcao}>
                          <input type="hidden" name="cliente_id" value={o.cliente_id} /><input type="hidden" name="servico_id" value={o.servico_id} />
                          <input type="hidden" name="voltar" value="/oportunidades/sugestoes" />
                          <button className="mini sec" type="submit">Criar orçamento</button>
                        </form>
                      )}
                      {[["1", "1 mês"], ["3", "3 meses"], ["12", "1 ano"]].map(([m, r]) => (
                        <form key={m} action={dispensarOportunidadeAcao}><input type="hidden" name="chave" value={o.chave} /><input type="hidden" name="meses" value={m} />
                          <button className="mini sec" type="submit">Dispensar por {r}</button></form>
                      ))}
                    </MenuMais>
                  </div>
                </td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
