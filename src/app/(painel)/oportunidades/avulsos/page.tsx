import Link from "next/link";
import { BotaoConfirmar, BotaoJanela, MenuMais } from "@/components/acoes";
import { exigirLogin } from "@/lib/auth";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { getDb } from "@/lib/db";
import { sistemaZapflow } from "@/lib/fechados";
import { pode } from "@/lib/usuarios";
import { brl, dataBR, hoje } from "@/lib/util";
import { listaOrcamentos, mensagemOrcamento, tabelaDePrecos, type Orcamento } from "@/lib/vendas";
import { Aviso } from "@/components/ui";
import { PedidoTexto } from "@/components/documentos";
import {
  aprovarOrcamentoAcao, criarOrcamentoAcao, desativarServicoAcao, recusarOrcamentoAcao, salvarServicoAcao,
} from "../../acoes-vendas";

type SP = Promise<{ ver?: string; o?: string; msg?: string }>;
const ORIGEM: Record<Orcamento["origem"], string> = { central: "Central", zapflow: "ZapFlow", portal: "Portal" };
const SITUACAO: Record<Orcamento["status"], [string, string]> = { aberto: ["warn", "Aguardando"], aprovado: ["ok", "Aprovado"], recusado: ["", "Recusado"] };
const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",");

/** Serviços avulsos: tabela de preços → orçamento → aprovação cria a fatura avulsa (e a nota sai pelo Faturamento). */
export default async function Avulsos({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "financeiro.editar");
  const sp = await searchParams;
  const db = getDb();
  const todos = sp.ver === "todos";
  const lista = listaOrcamentos(db, todos ? undefined : "aberto");
  const precos = tabelaDePrecos(db);
  const clientes = db.prepare(`SELECT id, nome FROM clientes WHERE ativo = 1 ORDER BY nome`).all() as { id: number; nome: string }[];
  const sel = sp.o ? listaOrcamentos(db).find((o) => String(o.id) === sp.o) : undefined;
  const zap = Boolean(sistemaZapflow(db));
  const venc = new Date(Date.parse(`${hoje()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);

  return (
    <>
      <Aviso msg={sp.msg} />

      {sel && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="barra"><h2 style={{ margin: 0 }}>Orçamento · {sel.cliente}</h2><Link className="btn sec mini" href="/oportunidades/avulsos">Fechar</Link></div>
          <p className="muted" style={{ marginTop: 4 }}>{sel.descricao} · {brl(sel.valor_centavos)}</p>
          <PedidoTexto key={sel.id} inicial={mensagemOrcamento(sel)} telefone={telefoneWhatsApp(sel.telefone)} zap={zap ? { origem: "orcamentos", nome: sel.cliente, clienteId: sel.cliente_id } : null} />
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="barra" style={{ marginBottom: 8 }}>
          <div className="abas" style={{ margin: 0 }}>
            <Link className={!todos ? "ativa" : ""} href="/oportunidades/avulsos">Aguardando</Link>
            <Link className={todos ? "ativa" : ""} href="/oportunidades/avulsos?ver=todos">Todos</Link>
          </div>
          {editar && <BotaoJanela rotulo="+ Novo orçamento" titulo="Novo orçamento" classe=""><form action={criarOrcamentoAcao}><div className="linha campos">
            <label>Cliente<select name="cliente_id" required defaultValue="">
              <option value="" disabled>escolha</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select></label>
            <label>Serviço<select name="servico_id" defaultValue="">
              <option value="">outro (escrever)</option>{precos.map((s) => <option key={s.id} value={s.id}>{s.nome} · {brl(s.valor_centavos)}</option>)}
            </select></label>
            <label>Descrição<input name="descricao" maxLength={120} placeholder="se for outro serviço" /></label>
            <label>Valor (R$)<input name="valor" inputMode="decimal" placeholder="da tabela" style={{ width: 110 }} /></label>
            <label>Pedido veio por<select name="origem" defaultValue="central"><option value="central">Central</option><option value="zapflow">ZapFlow</option><option value="portal">Portal</option></select></label></div>
            <div className="acoes janela-pe"><button type="submit">Criar orçamento</button></div></form></BotaoJanela>}
        </div>
        {lista.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhum orçamento {todos ? "" : "aguardando"}.</p> : (
          <div className="tabela"><table>
            <thead><tr><th>Data</th><th>Cliente</th><th>Serviço</th><th className="num">Valor</th><th>Origem</th><th>Situação</th>{editar && <th />}</tr></thead>
            <tbody>{lista.map((o) => (
              <tr key={o.id}>
                <td>{dataBR(o.criado_em)}</td>
                <td><Link href={`/clientes?id=${o.cliente_id}`}>{o.cliente}</Link></td>
                <td>{o.descricao}</td>
                <td className="num">{brl(o.valor_centavos)}</td>
                <td>{ORIGEM[o.origem]}</td>
                <td><span className={`tag ${SITUACAO[o.status][0]}`}>{SITUACAO[o.status][1]}</span>
                  {o.fatura_id && <div><Link href={`/faturamento?competencia=${(o.decidido_em ?? o.criado_em).slice(0, 7)}`} className="muted" style={{ fontSize: 13 }}>ver fatura</Link></div>}</td>
                {editar && <td>{o.status === "aberto" && (
                  <div className="acoes">
                    <Link className="btn mini sec" href={`/oportunidades/avulsos?o=${o.id}`}>Mandar</Link>
                    <form action={aprovarOrcamentoAcao}>
                      <input type="hidden" name="id" value={o.id} />
                      <BotaoConfirmar rotulo="Aprovar" classe="mini" perigo={false} titulo="Aprovar orçamento" confirmar="Aprovar e criar fatura"
                        texto={<><p style={{ marginTop: 0 }}>Cria a fatura avulsa de {brl(o.valor_centavos)} para {o.cliente}. Nada é enviado ao cliente; a nota fiscal sai pelo Faturamento.</p>
                          <label className="campo">Vencimento da fatura<input type="date" name="vencimento" defaultValue={venc} /></label></>} />
                    </form>
                    <MenuMais rotulo={`Mais ações: ${o.cliente}`}>
                      <form action={recusarOrcamentoAcao}><input type="hidden" name="id" value={o.id} />
                        <BotaoConfirmar rotulo="Cliente recusou…" classe="mini sec" titulo="Cliente recusou" confirmar="Marcar recusado" texto="O orçamento sai da lista de aguardando." /></form>
                    </MenuMais>
                  </div>
                )}</td>}
              </tr>))}
            </tbody>
          </table></div>
        )}
      </div>

      <details className="card" id="precos" open={sp.msg?.includes("tabela") ? true : undefined}>
        <summary>Tabela de preços ({precos.length})</summary>
        {precos.length > 0 && (
          <div className="tabela"><table>
            <thead><tr><th>Serviço</th><th className="num">Preço</th>{editar && <th />}</tr></thead>
            <tbody>{precos.map((s) => (
              <tr key={s.id}>
                <td>{s.nome}</td>
                <td className="num">{editar ? (
                  <form action={salvarServicoAcao} className="linha" style={{ justifyContent: "flex-end" }}>
                    <input type="hidden" name="id" value={s.id} /><input type="hidden" name="nome" value={s.nome} />
                    <input name="valor" defaultValue={reais(s.valor_centavos)} inputMode="decimal" aria-label={`Preço de ${s.nome}`} style={{ width: 100 }} />
                    <button className="mini sec" type="submit">Salvar</button>
                  </form>) : brl(s.valor_centavos)}</td>
                {editar && <td><form action={desativarServicoAcao}><input type="hidden" name="id" value={s.id} />
                  <BotaoConfirmar rotulo="Tirar" classe="mini sec" titulo="Tirar da tabela" confirmar="Tirar" texto={`"${s.nome}" sai da tabela. Orçamentos já feitos não mudam.`} /></form></td>}
              </tr>))}
            </tbody>
          </table></div>
        )}
        {editar && (
          <form action={salvarServicoAcao} className="linha campos" style={{ marginTop: 10 }}>
            <label>Serviço<input name="nome" required maxLength={80} placeholder="ex.: Declaração de IRPF" /></label>
            <label>Preço (R$)<input name="valor" required inputMode="decimal" placeholder="0,00" style={{ width: 110 }} /></label>
            <button type="submit">Incluir</button>
          </form>
        )}
      </details>
    </>
  );
}
