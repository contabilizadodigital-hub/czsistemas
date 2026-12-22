import Link from "next/link";
import { sistemaZapflow } from "@/lib/fechados";
import { BotaoConfirmar, BotaoJanela, MenuMais } from "@/components/acoes";
import { exigirLogin } from "@/lib/auth";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { atividadeRapida } from "@/lib/risco";
import { getDb } from "@/lib/db";
import { naAreaOuGeral } from "@/lib/financeiro";
import {
  candidatosAPedir, faturaParaDesconto, FORMAS, listarIndicacoes, mensagemAgradecimento, mensagemPedido, rankingIndicadores, SITUACOES, type Candidato, type Indicador,
} from "@/lib/indicacoes";
import { pode } from "@/lib/usuarios";
import { brl, dataBR, hoje } from "@/lib/util";
import { Ajuda, Aviso, Kpi } from "@/components/ui";
import { PedidoTexto } from "@/components/documentos";
import { agradecerIndicador, mudarIndicacao, novaIndicacao, pedirIndicacao } from "../../acoes-indicacoes";

type SP = Promise<{ aba?: string; ag?: string; p?: string; msg?: string }>;
const ABAS: [string, string][] = [["", "Quem indica"], ["lista", "Indicações"], ["pedir", "Pedir indicação"]];
const TAG: Record<string, string> = { em_conversa: "warn", virou_cliente: "ok", nao_fechou: "bad" };

/**
 * Indicações: quem indicou quem, quanto cada indicador trouxe, quem falta agradecer e a quem pedir.
 * Tudo manual: você registra, agradece e pede; a Central só organiza e monta as mensagens.
 */
export default async function Indicacoes({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("cadastros.ver");
  const editar = pode(u, "cadastros.editar");
  const verFin = pode(u, "financeiro.ver");
  const sp = await searchParams;
  const aba = sp.aba ?? "";
  const db = getDb();
  const d = hoje();
  const ind = listarIndicacoes(db);
  const ranking = rankingIndicadores(db);
  const pedir = aba === "pedir" || sp.p ? candidatosAPedir(db, d, await atividadeRapida(db)) : [];
  const umAno = `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
  const doAno = ind.filter((i) => i.data >= umAno);
  const viraram = doAno.filter((i) => i.situacao === "virou_cliente");
  const clientes = db.prepare(`SELECT id, nome FROM clientes WHERE ativo = 1 AND ${naAreaOuGeral("escritorio", "sistema_origem_id")} ORDER BY nome`).all() as { id: number; nome: string }[];
  const selAg = sp.ag ? ranking.find((r) => r.chave === sp.ag) : undefined;
  const selP = sp.p ? pedir.find((c) => String(c.id) === sp.p) : undefined;
  const aqui = `/relacionamento/indicacoes${aba ? `?aba=${aba}` : ""}`;

  return (
    <>
      <p className="sub">Quem te indica clientes, quanto isso trouxe de honorário, quem falta agradecer e a quem pedir indicação.</p>
      <Aviso msg={sp.msg} />

      <div className="grid kpis">
        <Kpi rot="Indicações em 12 meses" val={String(doAno.length)} det={`${doAno.filter((i) => i.situacao === "em_conversa").length} em conversa`} />
        <Kpi rot="Viraram cliente" val={String(viraram.length)} det={doAno.length ? `${Math.round((viraram.length / doAno.length) * 100)}% das indicações` : "—"} tom={viraram.length ? "pos" : undefined} />
        {verFin && <Kpi rot="Honorários vindos de indicação" val={`${brl(ind.filter((i) => i.situacao === "virou_cliente").reduce((t, i) => t + i.mensal, 0))}/mês`} det="assinaturas ativas dos indicados" />}
        <Kpi rot="Falta agradecer" val={String(ranking.filter((r) => r.aAgradecer > 0).length)} det="indicaram e ainda não foram agradecidos" tom={ranking.some((r) => r.aAgradecer) ? "neg" : undefined} />
      </div>

      {selAg && <Agradecer x={selAg} editar={editar} voltar={aqui} />}
      {selP && <Pedir c={selP} editar={editar} voltar={aqui} />}

      <div className="barra">
      <div className="abas" style={{ margin: 0 }}>
        {ABAS.map(([k, r]) => <Link key={k} className={aba === k ? "ativa" : ""} href={k ? `/relacionamento/indicacoes?aba=${k}` : "/relacionamento/indicacoes"}>{r}</Link>)}
      </div>
      {editar && (
          <BotaoJanela rotulo="+ Registrar indicação" titulo="Registrar indicação" classe="" largura={820}><form action={novaIndicacao}><div className="linha campos">
            <input type="hidden" name="voltar" value={aqui} />
            <label>Quem indicou<select name="indicador" required defaultValue="">
              <option value="" disabled>Escolha…</option>
              <option value="outro">Parceiro / outra pessoa (escreva ao lado)</option>
              {clientes.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.nome}</option>)}
            </select></label>
            <label>Nome do parceiro<input name="indicador_nome" placeholder="Ex.: João, gerente do banco" /></label>
            <label>Indicado<select name="indicado" required defaultValue="">
              <option value="" disabled>Escolha…</option>
              <option value="novo">Ainda não é cliente (escreva ao lado)</option>
              {clientes.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.nome}</option>)}
            </select></label>
            <label>Nome do indicado<input name="indicado_nome" placeholder="Nome ou empresa" /></label>
            <label>Telefone<input name="indicado_telefone" size={14} /></label>
            <label>Data<input type="date" name="data" defaultValue={d} /></label>
            <label>Situação<select name="situacao">{Object.entries(SITUACOES).map(([k, r]) => <option key={k} value={k}>{r}</option>)}</select></label>
            <label style={{ flex: 1, minWidth: 200 }}>Observação<input name="observacao" /></label></div>
            <div className="acoes janela-pe"><button type="submit">Registrar</button></div></form>
            <p className="muted" style={{ margin: "8px 0 0" }}>Se o indicado já é cliente cadastrado, escolha o nome dele: a indicação já conta como “virou cliente”.</p>
          </BotaoJanela>
      )}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        {aba === "" && (ranking.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhuma indicação registrada ainda.</p> : (
          <div className="tabela"><table>
            <thead><tr><th>Quem indica</th><th className="num">Indicações</th><th className="num">Viraram cliente</th>{verFin && <th className="num">Honorário trazido</th>}<th>Último agradecimento</th><th></th></tr></thead>
            <tbody>
              {ranking.map((r) => (
                <tr key={r.chave}>
                  <td>{r.cliente_id ? <Link href={`/clientes?id=${r.cliente_id}`}>{r.nome}</Link> : <>{r.nome}<div className="muted">parceiro</div></>}
                    <div className="muted">{r.indicados.slice(0, 3).join(", ")}{r.indicados.length > 3 ? "…" : ""}</div></td>
                  <td className="num">{r.indicacoes}</td>
                  <td className="num">{r.viraram}</td>
                  {verFin && <td className="num">{r.mensal ? `${brl(r.mensal)}/mês` : "—"}</td>}
                  <td>{r.agradecidoEm ? <>{dataBR(r.agradecidoEm)}<div className="muted">{FORMAS[r.agradecidoForma ?? ""] ?? r.agradecidoForma}</div></> : <span className="muted">nunca</span>}
                    {r.aAgradecer > 0 && <div><span className="tag warn">{r.aAgradecer} a agradecer</span></div>}</td>
                  <td><Link className={`btn mini ${r.aAgradecer ? "" : "sec"}`} href={`/relacionamento/indicacoes?ag=${encodeURIComponent(r.chave)}`}>Agradecer</Link></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ))}

        {aba === "lista" && (ind.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhuma indicação registrada ainda.</p> : (
          <div className="tabela"><table>
            <thead><tr><th>Data</th><th>Quem indicou</th><th>Indicado</th><th>Situação</th>{editar && <th></th>}</tr></thead>
            <tbody>
              {ind.map((i) => (
                <tr key={i.id}>
                  <td>{dataBR(i.data)}</td>
                  <td>{i.indicador_cliente_id ? <Link href={`/clientes?id=${i.indicador_cliente_id}`}>{i.indicador}</Link> : i.indicador}</td>
                  <td>{i.indicado_cliente_id ? <Link href={`/clientes?id=${i.indicado_cliente_id}`}>{i.indicado}</Link> : i.indicado}
                    {i.indicado_telefone && <div className="muted">{i.indicado_telefone}</div>}{i.observacao && <div className="muted">{i.observacao}</div>}</td>
                  <td><span className={`tag ${TAG[i.situacao]}`}>{SITUACOES[i.situacao]}</span>{verFin && i.mensal > 0 && <div className="muted">{brl(i.mensal)}/mês</div>}</td>
                  {editar && <td>
                    <div className="acoes" style={{ justifyContent: "flex-end" }}>
                      <BotaoJanela rotulo="Editar" titulo={`Indicação de ${i.indicado}`} classe="mini sec">
                        <form action={mudarIndicacao}>
                          <input type="hidden" name="id" value={i.id} /><input type="hidden" name="voltar" value={aqui} />
                          <div className="linha campos">
                            <label>Situação<select name="situacao" defaultValue={i.situacao}>{Object.entries(SITUACOES).map(([k, r]) => <option key={k} value={k}>{r}</option>)}</select></label>
                            {!i.indicado_cliente_id && <label>Ligar ao cliente cadastrado<select name="indicado_cliente_id" defaultValue="">
                              <option value="">—</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>}
                          </div>
                          <div className="acoes janela-pe"><button type="submit" name="acao" value="salvar">Salvar</button></div>
                        </form>
                      </BotaoJanela>
                      <MenuMais rotulo={`Mais ações: ${i.indicado}`}>
                        <form action={mudarIndicacao}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="voltar" value={aqui} />
                          <BotaoConfirmar rotulo="Excluir…" name="acao" value="excluir" titulo="Excluir indicação" confirmar="Excluir"
                            texto={<>A indicação de <strong>{i.indicado}</strong> sai do registro e do ranking.</>} /></form>
                      </MenuMais>
                    </div>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table></div>
        ))}

        {aba === "pedir" && (<>
          <p className="muted" style={{ marginTop: 0 }}>
            Clientes há 6 meses ou mais com você, sem atraso, sem documentos pendentes e sem mudança de plano, a quem você não pediu nos últimos
            6 meses. Quem já indicou antes aparece primeiro.
          </p>
          {pedir.length === 0 ? <p className="muted" style={{ margin: 0 }}>Ninguém na lista agora.</p> : (
            <div className="tabela"><table>
              <thead><tr><th>Cliente</th><th>Com você há</th>{verFin && <th className="num">Honorário</th>}<th>Já indicou</th><th>Último pedido</th><th></th></tr></thead>
              <tbody>
                {pedir.map((c) => (
                  <tr key={c.id}>
                    <td><Link href={`/clientes?id=${c.id}`}>{c.nome}</Link></td>
                    <td>{c.meses} meses</td>
                    {verFin && <td className="num">{brl(c.mensal)}</td>}
                    <td>{c.jaIndicou ? `${c.jaIndicou}×` : <span className="muted">—</span>}</td>
                    <td className="muted">{c.pedidoEm ? dataBR(c.pedidoEm) : "nunca"}</td>
                    <td><Link className="btn mini" href={`/relacionamento/indicacoes?aba=pedir&p=${c.id}`}>Pedir</Link></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </>)}
      </div>
    </>
  );
}

function Agradecer({ x, editar, voltar }: { x: Indicador; editar: boolean; voltar: string }) {
  const fat = x.cliente_id ? faturaParaDesconto(getDb(), x.cliente_id, hoje()) : null;
  return (
    <div className="card" style={{ marginBottom: 16, borderColor: "rgba(99,102,241,.35)" }}>
      <div className="barra" style={{ marginBottom: 8 }}>
        <div>
          <h2 style={{ marginBottom: 2 }}>Agradecer {x.nome}</h2>
          <p className="muted" style={{ margin: 0 }}>Indicou: {x.indicados.join(", ")}</p>
        </div>
        <Link className="btn sec" href={voltar}>Fechar</Link>
      </div>
      <PedidoTexto inicial={mensagemAgradecimento(x)} telefone={telefoneWhatsApp(x.telefone)} zap={sistemaZapflow(getDb()) ? { origem: "indicacoes", nome: x.nome } : null} />
      {editar && (
        <form action={agradecerIndicador} className="linha" style={{ marginTop: 12 }}>
          <input type="hidden" name="chave" value={x.chave} /><input type="hidden" name="voltar" value={voltar} />
          <label>Como agradeceu<select name="forma">{Object.entries(FORMAS).map(([k, r]) => <option key={k} value={k}>{r}</option>)}</select></label>
          <label style={{ flex: 1, minWidth: 220 }}>Detalhe (opcional)<input name="observacao" placeholder="Ex.: 10% de desconto em janeiro; cesta de Natal" /></label>
          {fat && <label>Desconto na fatura de {dataBR(fat.vencimento)} (R$) <Ajuda texto={`Só vale com "Desconto no honorário". Tira o valor da próxima fatura em aberto (${brl(fat.valor_centavos)}), que ainda não tem boleto no Inter nem nota. Vazio = só registra.`} />
            <input name="desconto" inputMode="decimal" placeholder="0,00" style={{ width: 110 }} /></label>}
          <button type="submit">Registrar agradecimento</button>
        </form>
      )}
      {!fat && <p className="muted" style={{ margin: "8px 0 0" }}>Se for dar desconto, lance na fatura (Faturamento) ou no valor da assinatura: aqui só fica registrado.</p>}
    </div>
  );
}

function Pedir({ c, editar, voltar }: { c: Candidato; editar: boolean; voltar: string }) {
  return (
    <div className="card" style={{ marginBottom: 16, borderColor: "rgba(99,102,241,.35)" }}>
      <div className="barra" style={{ marginBottom: 8 }}>
        <div>
          <h2 style={{ marginBottom: 2 }}>Pedir indicação a {c.nome}</h2>
          <p className="muted" style={{ margin: 0 }}>Com você há {c.meses} meses{c.jaIndicou ? ` · já indicou ${c.jaIndicou}×` : ""}</p>
        </div>
        <Link className="btn sec" href={voltar}>Fechar</Link>
      </div>
      <PedidoTexto inicial={mensagemPedido(c)} telefone={telefoneWhatsApp(c.telefone)} zap={sistemaZapflow(getDb()) ? { origem: "indicacoes", nome: c.nome, clienteId: c.id } : null} />
      {editar && (
        <form action={pedirIndicacao} style={{ marginTop: 12 }}>
          <input type="hidden" name="cliente_id" value={c.id} /><input type="hidden" name="voltar" value={voltar} />
          <button className="sec" type="submit">Registrar que pedi</button>
        </form>
      )}
    </div>
  );
}
