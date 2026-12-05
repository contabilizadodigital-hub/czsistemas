import Link from "next/link";
import { CampoArquivo } from "@/components/campos";
import { BotaoConfirmar } from "@/components/acoes";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { alvoDe, candidatos, confianca, contagem, lancamentos, sugestaoDespesa, ultimasImportacoes } from "@/lib/conciliacao";
import { lerConfig } from "@/lib/config";
import { resumoInter } from "@/lib/inter/servico";
import { pode, temEquipe } from "@/lib/usuarios";
import { brl, dataBR } from "@/lib/util";
import { Aviso, Kpi } from "@/components/ui";
import { EscolhaAlvo, MarcarSugestoes } from "@/components/conciliacao";
import { acaoConciliacao, importarArquivoExtrato, lancarDespesaExtrato } from "../acoes-conciliacao";

type SP = Promise<{ aba?: string; tipo?: string; msg?: string; lancar?: string }>;
const ABAS: [string, string][] = [["pendente", "A conciliar"], ["conciliado", "Conciliados"], ["ignorado", "Ignorados"]];
const TIPOS: [string, string][] = [["", "Entradas e saídas"], ["entradas", "Só entradas"], ["saidas", "Só saídas"]];
const CONF: Record<string, [string, string]> = { alta: ["ok", "alta"], media: ["warn", "média"], baixa: ["bad", "baixa"] };

const Valor = ({ v }: { v: number }) => <span className={v > 0 ? "pos" : "neg"}>{v > 0 ? "+" : "−"} {brl(Math.abs(v))}</span>;

/**
 * Conciliação bancária: importa o extrato do banco e sugere qual fatura ou despesa cada lançamento paga.
 * Nada é baixado sozinho: você marca, confere a escolha de cada linha e clica em "Dar baixa nas marcadas".
 */
export default async function Conciliacao({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "financeiro.editar");
  const sp = await searchParams;
  const aba = (ABAS.find(([k]) => k === sp.aba)?.[0] ?? "pendente") as "pendente" | "conciliado" | "ignorado";
  const tipo = sp.tipo ?? "";
  const db = getDb();
  const cont = contagem(db);
  const equipe = temEquipe(db);
  const lista = lancamentos(db, aba).filter((l) => !tipo || (tipo === "entradas" ? l.valor_centavos > 0 : l.valor_centavos < 0));
  const comSugestao = aba === "pendente" ? lista.map((l) => {
    const c = candidatos(db, l);
    return { l, c, conf: confianca(c) };
  }) : [];
  const altas = comSugestao.filter((x) => x.conf === "alta").length;
  const imps = ultimasImportacoes(db);
  const inter = resumoInter(db);
  const aLancar = editar && aba === "pendente" && sp.lancar ? comSugestao.find((x) => String(x.l.id) === sp.lancar && x.l.valor_centavos < 0)?.l : undefined;
  const categorias = aLancar ? lerConfig(db, "categorias_despesa") : [];
  const sug = aLancar ? sugestaoDespesa(aLancar, categorias) : null;
  const sistemas = aLancar ? (db.prepare(`SELECT id, nome FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as { id: number; nome: string }[]) : [];
  const qs = (k: Record<string, string>) => {
    const p = new URLSearchParams({ ...(aba !== "pendente" ? { aba } : {}), ...(tipo ? { tipo } : {}), ...k });
    for (const [a, b] of [...p.entries()]) if (!b) p.delete(a);
    const s = p.toString();
    return `/conciliacao${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <h1>Conciliação bancária</h1>
      <p className="sub">
        Importe o extrato do banco (OFX ou CSV) e a Central sugere qual fatura de cliente ou despesa cada lançamento paga, pelo valor,
        pela data e pelo nome ou CPF/CNPJ que aparece no extrato.
      </p>
      <Aviso msg={sp.msg} />
      {inter.confirmados.length > 0 && (
        <div className="aviso" role="status" style={{ marginBottom: 16 }}>
          O Banco Inter já confirmou {inter.confirmados.length} pagamento(s) de boleto/Pix
          ({brl(inter.confirmados.reduce((t, x) => t + x.valor_centavos, 0))}). Dê a baixa por lá, com a data e a forma vindas do banco:{" "}
          <Link href="/faturamento#inter">ver no Faturamento</Link>. Depois, ao importar o extrato, o crédito aparece aqui ligado à fatura já paga.
        </div>
      )}

      <div className="grid kpis">
        <Kpi rot="A conciliar" val={String(cont.pendente.n)} det={`${brl(cont.pendente.entradas)} em entradas · ${brl(cont.pendente.saidas)} em saídas`} />
        <Kpi rot="Com sugestão de alta confiança" val={String(altas)} det="nome ou documento batem com a fatura" tom="pos" />
        <Kpi rot="Conciliados" val={String(cont.conciliado.n)} det={`${brl(cont.conciliado.entradas)} recebidos`} />
        <Kpi rot="Ignorados" val={String(cont.ignorado.n)} det="tarifas, transferências entre contas…" />
      </div>

      {editar && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Importar extrato</h2>
          <form action={importarArquivoExtrato} className="barra" style={{ justifyContent: "flex-start", marginBottom: 8 }}>
            <CampoArquivo name="arquivo" accept=".ofx,.qfx,.csv,.txt" required />
            <button>Importar</button>
          </form>
          <p className="muted" style={{ margin: 0 }}>
            No internet banking, exporte o extrato em <b>OFX</b> (também chamado “Money” ou “Quicken”), o mais completo; ou em <b>CSV</b> com as colunas
            Data, Descrição/Histórico e Valor (ou Crédito e Débito). Pode importar o mesmo período de novo: o que já foi importado é pulado.
          </p>
          {imps.length > 0 && (
            <p className="muted" style={{ margin: "8px 0 0" }}>
              Últimas importações: {imps.map((i) => `${dataBR(i.criado_em)} ${i.arquivo ?? ""} (${i.novos} de ${i.lidos} novos${equipe && i.usuario_nome ? `, ${i.usuario_nome}` : ""})`).join(" · ")}
            </p>
          )}
        </div>
      )}

      <div className="abas">
        {ABAS.map(([k, r]) => <Link key={k} className={aba === k ? "ativa" : ""} href={`/conciliacao?${new URLSearchParams({ ...(k !== "pendente" ? { aba: k } : {}), ...(tipo ? { tipo } : {}) })}`}>{r} ({cont[k as keyof typeof cont].n})</Link>)}
      </div>
      <div className="barra">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {TIPOS.map(([k, r]) => <Link key={k} className={`btn ${tipo === k ? "" : "sec"}`} style={{ padding: "5px 11px", fontSize: 13 }} href={qs({ tipo: k })}>{r}</Link>)}
        </div>
      </div>

      {aLancar && sug && (
        <div className="card" style={{ marginBottom: 16, borderColor: "rgba(99,102,241,.35)" }}>
          <div className="barra" style={{ marginBottom: 8 }}>
            <div>
              <h2 style={{ marginBottom: 2 }}>Lançar como despesa</h2>
              <p className="muted" style={{ margin: 0 }}>{dataBR(aLancar.data)} · {aLancar.descricao} · <Valor v={aLancar.valor_centavos} /></p>
            </div>
            <Link className="btn sec" href={qs({ lancar: "" })}>Fechar</Link>
          </div>
          <form action={lancarDespesaExtrato} className="linha">
            <input type="hidden" name="id" value={aLancar.id} />
            <input type="hidden" name="tipo" value={tipo} />
            <label>Descrição<input name="descricao" defaultValue={sug.descricao} required size={34} /></label>
            <label>Fornecedor<input name="fornecedor" defaultValue={sug.fornecedor} /></label>
            <label>Categoria<select name="categoria" defaultValue={sug.categoria}>{categorias.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label>Sistema<select name="sistema_id"><option value="">Geral / empresa</option>{sistemas.map((x) => <option key={x.id} value={x.id}>{x.nome.split(" (")[0]}</option>)}</select></label>
            <button type="submit">Lançar e conciliar</button>
          </form>
          <p className="muted" style={{ margin: "8px 0 0" }}>A despesa entra já paga, com a data ({dataBR(aLancar.data)}) e o valor ({brl(-aLancar.valor_centavos)}) do extrato. Se desfizer a conciliação, a despesa é apagada.</p>
        </div>
      )}

      <form action={acaoConciliacao}>
        <input type="hidden" name="aba" value={aba} />
        <div className="card">
          {lista.length === 0 ? <p className="muted" style={{ margin: 0 }}>{aba === "pendente" ? "Nada a conciliar. Importe um extrato acima." : "Nenhum lançamento aqui."}</p> : aba === "pendente" ? (<>
            {editar && (
              <div className="barra">
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}><MarcarSugestoes total={altas} /></div>
                <button>Dar baixa nas marcadas</button>
              </div>
            )}
            <div className="tabela"><table>
              <thead><tr>{editar && <th></th>}<th>Data</th><th>No extrato</th><th className="num">Valor</th><th>É o pagamento de</th><th>Confiança</th>{editar && <th></th>}</tr></thead>
              <tbody>
                {comSugestao.map(({ l, c, conf }) => (
                  <tr key={l.id}>
                    {editar && <td><input type="checkbox" name="marcar" value={l.id} id={`marcar_${l.id}`} data-alta={conf === "alta" ? "1" : "0"} disabled={!c.length} aria-label="Marcar" /></td>}
                    <td>{dataBR(l.data)}</td>
                    <td style={{ maxWidth: 320 }}>{l.descricao}</td>
                    <td className="num"><Valor v={l.valor_centavos} /></td>
                    <td>
                      {c.length === 0 ? (
                        <span className="muted">
                          Nenhuma {l.valor_centavos > 0 ? "fatura" : "despesa"} em aberto com este valor.{" "}
                          {l.valor_centavos > 0 && <Link href="/faturamento">Faturamento</Link>}
                        </span>
                      ) : editar ? (
                        <EscolhaAlvo id={l.id} padrao={`${c[0].tipo}:${c[0].id}`}>
                          {c.map((x) => (
                            <option key={`${x.tipo}:${x.id}`} value={`${x.tipo}:${x.id}`}>
                              venc. {dataBR(x.vencimento)} · {x.titulo} — {x.detalhe}{x.jaPaga ? " · já baixada" : ""}
                            </option>
                          ))}
                          <option value="">— nenhuma destas —</option>
                        </EscolhaAlvo>
                      ) : <span>{c[0].titulo} — {c[0].detalhe}</span>}
                      {c[0]?.jaPaga && <div className="muted">já estava baixada à mão: só liga ao extrato, sem mudar nada</div>}
                    </td>
                    <td>{conf ? <span className={`tag ${CONF[conf][0]}`}>{CONF[conf][1]}</span> : "—"}{c.length > 1 && <div className="muted">{c.length} opções</div>}</td>
                    {editar && <td style={{ whiteSpace: "nowrap" }}>
                      {l.valor_centavos < 0 && <Link className="btn sec" style={{ padding: "5px 11px", fontSize: 13, marginRight: 6 }} href={qs({ lancar: String(l.id) })}>Lançar como despesa</Link>}
                      <button className="mini sec" name="ignorar" value={l.id}>Ignorar</button>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table></div>
            {editar && <div className="barra" style={{ marginTop: 12, marginBottom: 0 }}><span className="muted">A baixa usa a data do extrato como data de pagamento. Pode ser desfeita na aba Conciliados.</span><button>Dar baixa nas marcadas</button></div>}
          </>) : (
            <div className="tabela"><table>
              <thead><tr><th>Data</th><th>No extrato</th><th className="num">Valor</th><th>{aba === "conciliado" ? "Pagou" : ""}</th><th>{equipe ? "Quem" : "Quando"}</th>{editar && <th></th>}</tr></thead>
              <tbody>
                {lista.map((l) => (
                  <tr key={l.id}>
                    <td>{dataBR(l.data)}</td>
                    <td style={{ maxWidth: 320 }}>{l.descricao}</td>
                    <td className="num"><Valor v={l.valor_centavos} /></td>
                    <td>{aba === "conciliado" ? <>{alvoDe(db, l)}{l.baixou === 0 && <div className="muted">já estava baixada; só ligada ao extrato</div>}{l.baixou === 2 && <div className="muted">despesa criada a partir do extrato</div>}</> : ""}</td>
                    <td className="muted">{equipe ? (l.usuario_nome ?? "—") : ""}{l.conciliado_em ? `${equipe ? " · " : ""}${dataBR(l.conciliado_em)}` : ""}</td>
                    {editar && <td>{aba === "conciliado"
                      ? <BotaoConfirmar rotulo="Desfazer" classe="mini sec" name="desfazer" value={l.id} titulo="Desfazer conciliação" confirmar="Desfazer"
                          texto={<>O lançamento de {dataBR(l.data)} volta para “A conciliar”{l.baixou === 1 ? " e a baixa feita por ele é desfeita (a fatura ou despesa volta a ficar em aberto)" : ""}{l.baixou === 2 ? " e a despesa criada a partir dele é removida" : ""}.</>} />
                      : <button className="mini sec" name="restaurar" value={l.id}>Voltar para a conciliar</button>}</td>}
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
      </form>
    </>
  );
}
