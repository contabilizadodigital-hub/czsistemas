import Link from "next/link";
import { lerPix } from "@/lib/pix";
import { boletosAbertosSemFatura, cobrancasPorFatura, confirmadosPeloBanco, infoCredenciaisInter, lerInter, NOME_SITUACAO } from "@/lib/inter/servico";
import { buscarPagamentosInter, cancelarCobrancaInterAcao, darBaixaInterAcao, gerarCobrancaInterAcao } from "../acoes-inter";
import { BotaoConfirmar } from "@/components/acoes";
import { Copiar } from "@/components/cobranca";
import { sistemaZapflow } from "@/lib/fechados";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { pode } from "@/lib/usuarios";
import { naArea, naAreaOuGeral } from "@/lib/financeiro";
import { brl, dataBR, hoje, mesAtual, nomeMes, somarMeses } from "@/lib/util";
import { MenuMais } from "@/components/acoes";
import { AcaoStatus, Ajuda, Aviso, Kpi, SeletorMes } from "@/components/ui";
import { acaoPrincipal, precisaAtencao, situacaoFatura, type LinhaFatura } from "@/lib/faturamento-tela";
import { BotaoEmitir, EmitirLote, ListaErros, MarcarNotas, MenuNota } from "@/components/nfse";
import { telefoneWhatsApp } from "@/lib/cobranca";
import {
  errosDaNota, filaParaEmitir, lerFiscal, mensagemEnvio, NOME_STATUS, notasPorFatura, ondeCorrigir, TEXTO_PRAZO_CANCELAMENTO, type Nota,
} from "@/lib/nfse/servico";
import { gerarFaturas, novaFatura, statusFatura as acaoStatus } from "../acoes";

type SP = Promise<{ competencia?: string; sistema?: string; status?: string; nota?: string; msg?: string }>;

const TOM_NOTA: Record<string, string> = { emitida: "ok", cancelada: "info", rejeitada: "bad", erro: "bad", emitindo: "warn", cancelando: "warn", preparada: "info" };

export default async function Faturamento({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "financeiro.editar");
  const sp = await searchParams;
  const comp = sp.competencia || mesAtual();
  const db = getDb();
  const zapOn = Boolean(sistemaZapflow(db));
  const d = hoje();
  const sistemas = db.prepare(`SELECT id, nome, cor FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as { id: number; nome: string; cor: string }[];
  const clientes = db.prepare(`SELECT id, nome FROM clientes WHERE ativo = 1 AND ${naAreaOuGeral("escritorio", "sistema_origem_id")} ORDER BY nome`).all() as { id: number; nome: string }[];

  const filtros: string[] = ["f.competencia = ?", naArea("escritorio", "f.sistema_id")];
  const args: (string | number)[] = [comp];
  if (sp.sistema) { filtros.push("f.sistema_id = ?"); args.push(Number(sp.sistema)); }

  const todas = db.prepare(`
    SELECT f.*, c.nome AS cliente, c.telefone, c.email, s.nome AS sistema, s.cor FROM faturas f
    JOIN clientes c ON c.id = f.cliente_id JOIN sistemas s ON s.id = f.sistema_id
    WHERE ${filtros.join(" AND ")} ORDER BY f.vencimento, c.nome`).all(...args) as Record<string, any>[];

  // NFS-e: coluna "Nota" aparece quando o CNPJ do escritório está em Configurações › Fiscal
  const fiscal = lerFiscal(db);
  const nfse = Boolean(fiscal.cnpj);
  const notas = nfse ? notasPorFatura(db, todas.map((f) => f.id)) : new Map<number, Nota>();
  const notaViva = (id: number) => { const n = notas.get(id); return n && n.status !== "cancelada" ? n : null; };
  const comProblema = (id: number) => ["rejeitada", "erro"].includes(notas.get(id)?.status ?? "");
  const estadoNota = (id: number) => ({ nfse, viva: Boolean(notaViva(id)), problema: comProblema(id) });
  // filtro de situação: abre em "Precisa de atenção" quando há algo para fazer no mês
  const FILTRO: Record<string, (f: Record<string, any>) => boolean> = {
    atencao: (f) => precisaAtencao(f as LinhaFatura, estadoNota(f.id), d),
    pendente: (f) => f.status === "pendente" && f.vencimento >= d,
    atrasada: (f) => f.status === "pendente" && f.vencimento < d,
    paga: (f) => f.status === "paga",
    canceladas: (f) => f.status === "cancelada",
    todas: () => true,
  };
  const contagem = Object.fromEntries(Object.entries(FILTRO).map(([k, fn]) => [k, todas.filter(fn).length])) as Record<string, number>;
  const situacao = sp.status && FILTRO[sp.status] ? sp.status : contagem.atencao > 0 ? "atencao" : "todas";
  const porSituacao = todas.filter(FILTRO[situacao]);
  const faturas = sp.nota === "sem" ? porSituacao.filter((f) => f.status !== "cancelada" && !notaViva(f.id))
    : sp.nota === "problema" ? porSituacao.filter((f) => comProblema(f.id)) : porSituacao;
  const problemasGerais = nfse ? db.prepare(`SELECT n.fatura_id, f.competencia, c.nome AS cliente, n.status FROM nfse_notas n
      JOIN faturas f ON f.id = n.fatura_id JOIN clientes c ON c.id = f.cliente_id
      WHERE n.ambiente = ? AND n.status IN ('rejeitada','erro') ORDER BY f.competencia`).all(fiscal.ambiente) as { fatura_id: number; competencia: string; cliente: string; status: string }[] : [];
  const fila = nfse ? filaParaEmitir(db) : [];
  // Banco Inter: aparece depois que as credenciais foram enviadas em Configurações › Banco Inter
  const inter = Boolean(infoCredenciaisInter(db));
  const interSandbox = lerInter(db).ambiente === "sandbox";
  const cobInter = inter ? cobrancasPorFatura(db, todas.map((f) => f.id)) : new Map();
  const confirmados = inter ? confirmadosPeloBanco(db) : [];
  const abertosSemFatura = inter ? boletosAbertosSemFatura(db) : [];

  const tot = (fn: (f: Record<string, any>) => boolean) => todas.filter(fn).reduce((t, f) => t + f.valor_centavos, 0);
  const ativas = (f: Record<string, any>) => f.status !== "cancelada";
  const voltar = `/faturamento?competencia=${comp}${sp.sistema ? `&sistema=${sp.sistema}` : ""}${sp.status ? `&status=${sp.status}` : ""}`;
  const qs = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams({ competencia: comp, ...(sp.sistema ? { sistema: sp.sistema } : {}), ...(sp.status ? { status: sp.status } : {}), ...(sp.nota ? { nota: sp.nota } : {}) });
    for (const [k, v] of Object.entries(extra)) v ? p.set(k, v) : p.delete(k);
    return `/faturamento?${p}`;
  };

  return (
    <>
      <div className="barra">
        <div><h1>Faturamento</h1><p className="sub" style={{ margin: 0 }}>Faturas de {nomeMes(comp)} de todos os sistemas.</p></div>
        <div className="acoes">
          <Link className="btn sec" href="/cobranca">Cobrança →</Link>
          <SeletorMes caminho="/faturamento" competencia={comp} manter={{ sistema: sp.sistema, status: sp.status, nota: sp.nota }} />
        </div>
      </div>
      <Aviso msg={sp.msg} />

      <div className="grid kpis">
        <Kpi rot="Faturado" val={brl(tot(ativas))} det={`${todas.filter(ativas).length} fatura(s)`} />
        <Kpi rot="Recebido" val={brl(tot((f) => f.status === "paga"))} tom="pos" />
        <Kpi rot="A receber" val={brl(tot((f) => f.status === "pendente" && f.vencimento >= d))} />
        <Kpi rot="Em atraso" val={brl(tot((f) => f.status === "pendente" && f.vencimento < d))} tom="neg" />
      </div>

      {nfse && editar && (fila.length > 0 || problemasGerais.length > 0) && (
        <div className="card" id="fila" style={{ marginBottom: 16 }}>
          <div className="barra"><h2 style={{ margin: 0 }}>Notas para emitir</h2>
            {fiscal.ambiente === "2" && <span className="tag warn">Ambiente de testes</span>}</div>
          {fila.length > 0 && (
            <>
              <p className="muted" style={{ marginTop: 0 }}>
                {fila.length} fatura(s) {fiscal.emissao_auto === "ao_baixar" ? "paga(s)" : "gerada(s)"} sem nota. Marque e confirme em lote; nada é emitido sem você.
              </p>
              <div className="tabela"><table>
                <thead><tr><th><MarcarNotas form="notas" /></th><th>Cliente</th><th>Competência</th><th className="num">Valor</th></tr></thead>
                <tbody>{fila.map((x) => (
                  <tr key={x.id}>
                    <td><input type="checkbox" name="nota_ids" value={x.id} form="notas" aria-label={`Selecionar ${x.cliente}`} /></td>
                    <td><Link href={`/clientes?id=${x.cliente_id}`}>{x.cliente}</Link></td><td>{nomeMes(x.competencia)}</td><td className="num">{brl(x.valor_centavos)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </>
          )}
          {problemasGerais.length > 0 && (
            <p style={{ margin: "10px 0 0" }}>
              <span className="tag bad">{problemasGerais.length} com problema</span>{" "}
              {problemasGerais.slice(0, 6).map((p, i) => (
                <span key={p.fatura_id}>{i > 0 && ", "}<Link href={`/faturamento?competencia=${p.competencia}&nota=problema`}>{p.cliente} ({nomeMes(p.competencia)})</Link></span>
              ))}
            </p>
          )}
          <div className="acoes" style={{ marginTop: 10 }}><EmitirLote form="notas" /></div>
        </div>
      )}
      {nfse && editar && <form id="notas" />}

      {inter && (
        <div className="card" id="inter" style={{ marginBottom: 16 }}>
          <div className="barra" style={{ marginBottom: confirmados.length ? 8 : 0 }}>
            <div>
              <h2 style={{ marginBottom: 2 }}>Banco Inter{interSandbox && <span className="tag warn" style={{ marginLeft: 8 }}>sandbox</span>}</h2>
              <p className="muted" style={{ margin: 0 }}>
                {confirmados.length ? `${confirmados.length} pagamento(s) confirmado(s) pelo banco esperando a sua baixa.` : "Busque os pagamentos para ver o que o banco já confirmou."}
              </p>
            </div>
            <form action={buscarPagamentosInter}><input type="hidden" name="voltar" value={voltar} /><button className="sec" type="submit">Buscar pagamentos no Inter</button></form>
          </div>
          {confirmados.length > 0 && (
            <div className="tabela"><table>
              <thead><tr><th>Cliente</th><th>Fatura</th><th>Pago em</th><th className="num">Fatura</th><th className="num">Recebido</th><th></th></tr></thead>
              <tbody>
                {confirmados.map((x) => (
                  <tr key={x.fatura_id}>
                    <td><Link href={`/clientes?id=${x.cliente_id}`}>{x.cliente}</Link></td>
                    <td>{x.descricao}<div className="muted">{nomeMes(x.competencia)} · venc. {dataBR(x.vencimento)}</div></td>
                    <td>{x.data_pagamento ? dataBR(x.data_pagamento) : "—"}<div className="muted">{x.origem === "PIX" ? "Pix" : x.origem === "BOLETO" ? "Boleto" : ""}</div></td>
                    <td className="num">{brl(x.valor_centavos)}</td>
                    <td className={`num ${x.divergente ? "neg" : ""}`}>{x.recebido_centavos !== null ? brl(x.recebido_centavos) : "—"}</td>
                    <td>{editar && (x.divergente
                      ? <span className="muted">valor menor: confira antes de dar baixa</span>
                      : <form action={darBaixaInterAcao}><input type="hidden" name="id" value={x.fatura_id} /><input type="hidden" name="voltar" value={voltar} />
                          <button className="mini" type="submit">Dar baixa</button></form>)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          {abertosSemFatura.length > 0 && (
            <>
              <h3 style={{ margin: "14px 0 4px" }}>Boleto ainda aberto no Inter</h3>
              <p className="muted" style={{ margin: "0 0 8px" }}>A fatura já está paga ou cancelada aqui, mas o boleto e o Pix ainda valem no banco: o cliente conseguiria pagar de novo.</p>
              <div className="tabela"><table>
                <thead><tr><th>Cliente</th><th>Fatura</th><th>Na Central</th><th>No Inter</th><th className="num">Valor</th><th></th></tr></thead>
                <tbody>
                  {abertosSemFatura.map((x) => (
                    <tr key={x.fatura_id}>
                      <td><Link href={`/clientes?id=${x.cliente_id}`}>{x.cliente}</Link></td>
                      <td>{x.descricao}</td>
                      <td>{x.status_fatura === "paga" ? "Paga" : "Cancelada"}</td>
                      <td>{NOME_SITUACAO[x.situacao]}</td>
                      <td className="num">{brl(x.valor_centavos)}</td>
                      <td>{editar && (
                        <form action={cancelarCobrancaInterAcao}>
                          <input type="hidden" name="id" value={x.fatura_id} /><input type="hidden" name="voltar" value={voltar} />
                          <input type="hidden" name="motivo" value={x.status_fatura === "paga" ? "Fatura paga por outro meio" : "Fatura cancelada"} />
                          <BotaoConfirmar rotulo="Cancelar no Inter…" titulo="Cancelar o boleto no Inter" confirmar="Cancelar no Inter"
                            texto={<>O boleto e o Pix de <strong>{x.cliente}</strong> ({brl(x.valor_centavos)}) deixam de valer no banco. A fatura não muda na Central.</>} />
                        </form>)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </>
          )}
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="barra" style={{ marginBottom: 8 }}>
          <div className="abas" style={{ margin: 0 }}>
            {[["atencao", "Precisa de atenção"], ["atrasada", "Atrasadas"], ["pendente", "No prazo"], ["paga", "Pagas"], ["canceladas", "Canceladas"], ["todas", "Todas"]].map(([k, r]) => (
              <Link key={k} className={situacao === k ? "ativa" : ""} href={qs({ status: k })}>{r} <b>{contagem[k]}</b></Link>
            ))}
          </div>
          <form className="linha" action="/faturamento" style={{ gap: 8, alignItems: "center" }}>
            <input type="hidden" name="competencia" value={comp} />
            {sp.status && <input type="hidden" name="status" value={sp.status} />}
            <select name="sistema" defaultValue={sp.sistema ?? ""} aria-label="Sistema">
              <option value="">Sistema: todos</option>
              {sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome.split(" (")[0]}</option>)}
            </select>
            {nfse && (
              <select name="nota" defaultValue={sp.nota ?? ""} aria-label="Nota">
                <option value="">Nota: todas</option><option value="sem">Sem nota</option><option value="problema">Nota com problema</option>
              </select>
            )}
            <button className="sec mini" type="submit">Filtrar</button>
          </form>
        </div>
        <div className="tabela"><table>
          <thead><tr><th>Cliente</th><th>Sistema</th><th>Descrição</th><th>Vencimento</th><th>Situação</th><th className="num">Valor</th>{nfse && <th><span className="nota-cel">{editar && <MarcarNotas form="notas" />}Nota</span></th>}<th></th></tr></thead>
          <tbody>
            {faturas.length === 0 && <tr><td colSpan={nfse ? 8 : 7} className="muted">Nenhuma fatura. Use “Gerar faturas do mês” abaixo para criar as cobranças das assinaturas.</td></tr>}
            {faturas.map((f) => {
              const sit = situacaoFatura(f as LinhaFatura, d);
              const principal = acaoPrincipal(f as LinhaFatura, estadoNota(f.id), d);
              return (
                <tr key={f.id}>
                  <td><Link href={`/clientes?id=${f.cliente_id}`}>{f.cliente}</Link></td>
                  <td><span className="dot" style={{ background: f.cor }} />{f.sistema.split(" (")[0]}</td>
                  <td>{f.descricao}{f.externo_id && <div className="muted">ext. #{f.externo_id}</div>}</td>
                  <td>{dataBR(f.vencimento)}</td>
                  <td><span className={`tag ${sit.tom}`}>{sit.rotulo}</span>
                    {f.status_origem === "sem_informacao" && <> <span className="tag inativo">sem informação</span> <Ajuda rotulo="Sem informação" texto="O sistema de origem não informou a situação desta fatura. A Central não supõe que foi paga: confira e dê baixa se for o caso." /></>}
                    {f.pago_em && <div className="muted">{dataBR(f.pago_em)}{f.forma_pagamento ? ` · ${f.forma_pagamento}` : ""}</div>}
                    {cobInter.get(f.id) && <div className="muted">Inter: {NOME_SITUACAO[cobInter.get(f.id)!.situacao as keyof typeof NOME_SITUACAO]}</div>}</td>
                  <td className="num">{brl(f.valor_centavos)}</td>
                  {nfse && <td><CelulaNota f={f} n={notas.get(f.id) ?? null} editar={editar} modelo={fiscal.modelo_envio} zapOn={zapOn} /></td>}
                  <td>
{editar && (<>
                    <div className="acoes" style={{ flexWrap: "nowrap", justifyContent: "flex-end" }}>
                      {principal === "cobrar" && <Link className="btn mini" href={`/cobranca?f=${f.id}`}>Cobrar</Link>}
                      {principal === "baixa" && <DarBaixa f={f} voltar={voltar} />}
                      {principal === "emitir" && <BotaoEmitir faturaId={f.id} rotulo="Emitir nota" classe="mini" />}
                      <MenuMais rotulo={`Mais ações da fatura de ${f.cliente}`}>
                        {principal === "cobrar" && <DarBaixa f={f} voltar={voltar} classe="mini sec" />}
                        {nfse && f.status === "pendente" && !notaViva(f.id) && <BotaoEmitir faturaId={f.id} rotulo="Emitir nota antes do pagamento…" classe="mini sec" />}
                        {inter && f.status === "pendente" && <MenuInter f={f} c={cobInter.get(f.id) ?? null} voltar={voltar} />}
                        {f.status === "pendente" && (
                          <AcaoStatus action={acaoStatus} id={f.id} status="cancelada" rotulo="Cancelar fatura…" voltar={voltar} classe="mini perigo"
                            confirmar={{ titulo: "Cancelar fatura", botao: "Cancelar fatura",
                              texto: <>A fatura de <strong>{f.cliente}</strong> ({f.descricao}, {brl(f.valor_centavos)}) sai do faturamento e da cobrança. Dá para reabrir depois.</> }} />
                        )}
                        {f.status !== "pendente" && (
                          <AcaoStatus action={acaoStatus} id={f.id} status="pendente" rotulo={f.status === "paga" ? "Desfazer baixa…" : "Reabrir fatura…"} voltar={voltar} classe="mini sec"
                            confirmar={{ titulo: f.status === "paga" ? "Desfazer a baixa" : "Reabrir fatura", botao: f.status === "paga" ? "Desfazer baixa" : "Reabrir",
                              texto: f.status === "paga"
                                ? <>A fatura de <strong>{f.cliente}</strong> volta a ficar pendente e a data de pagamento é apagada.</>
                                : <>A fatura de <strong>{f.cliente}</strong> volta a ficar pendente e entra de novo na cobrança.</> }} />
                        )}
                      </MenuMais>
                    </div>

</>)}                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
        {nfse && editar && fila.length === 0 && problemasGerais.length === 0 && <div className="acoes" style={{ marginTop: 10 }}><EmitirLote form="notas" /></div>}
      </div>

{editar && (<>
      <div className="grid duas">
        <div className="card">
          <h2>Gerar faturas do mês</h2>
          <p className="muted">Cria as cobranças de {nomeMes(comp)} para todas as assinaturas ativas (mensal, trimestral e anual). Pode rodar de novo sem duplicar.</p>
          <form action={gerarFaturas} className="linha">
            <input type="hidden" name="competencia" value={comp} />
            <button type="submit">Gerar faturas de {nomeMes(comp)}</button>
          </form>
        </div>
        <div className="card">
          <h2>Fatura avulsa</h2>
          <form action={novaFatura} className="linha">
            <label>Cliente<select name="cliente_id" required>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
            <label>Sistema<select name="sistema_id">{sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome.split(" (")[0]}</option>)}</select></label>
            <label>Descrição<input name="descricao" placeholder="Implantação, consultoria…" required /></label>
            <label>Valor (R$)<input name="valor" inputMode="decimal" placeholder="0,00" required size={9} /></label>
            <label>Vencimento<input type="date" name="vencimento" defaultValue={`${comp}-10`} required /></label>
            <button type="submit">Criar</button>
          </form>
        </div>
      </div>
</>)}
    </>
  );
}

/** Dar baixa: a forma de pagamento é escolhida na janela de confirmação, não na linha. */
function DarBaixa({ f, voltar, classe = "mini" }: { f: Record<string, any>; voltar: string; classe?: string }) {
  return (
    <AcaoStatus action={acaoStatus} id={f.id} status="paga" rotulo="Dar baixa" voltar={voltar} classe={classe}
      confirmar={{ titulo: "Dar baixa", botao: "Dar baixa", perigo: false, texto: <>
        <p style={{ marginTop: 0 }}>Fatura de <strong>{f.cliente}</strong> · {f.descricao} · <strong>{brl(f.valor_centavos)}</strong></p>
        <label>Forma de pagamento
          <select name="forma_pagamento" defaultValue="pix">
            <option value="pix">Pix</option><option value="boleto">Boleto</option><option value="cartao">Cartão</option><option value="transferencia">Transferência</option>
          </select>
        </label>
        <p className="muted" style={{ marginBottom: 0 }}>A data do pagamento fica como hoje. Para outra data, use a Conciliação bancária.</p>
      </> }} />
  );
}

/** Coluna "Nota": situação, número, ações e o motivo da rejeição em português. */
function CelulaNota({ f, n, editar, modelo, zapOn = false }: { f: Record<string, any>; n: Nota | null; editar: boolean; modelo: string; zapOn?: boolean }) {
  const viva = n && n.status !== "cancelada" ? n : null;
  const podeMarcar = editar && f.status !== "cancelada" && (!viva || ["rejeitada", "erro"].includes(viva.status));
  const erros = n && ["rejeitada", "erro"].includes(n.status) ? errosDaNota(n).map(ondeCorrigir) : [];
  return (
    <div>
      <div className="nota-cel">
        {podeMarcar && <input type="checkbox" name="nota_ids" value={f.id} form="notas" aria-label={`Selecionar nota de ${f.cliente}`} />}
        {n ? <span className={`tag ${TOM_NOTA[n.status] ?? "info"}`}>{NOME_STATUS[n.status]}</span> : <span className="muted">—</span>}
        {n?.numero_nfse && n.status !== "rejeitada" && <span className="muted">nº {n.numero_nfse}</span>}
        {n && ["emitida", "cancelada"].includes(n.status) && (
          <MenuNota
            nota={{ id: n.id, chave: n.chave_acesso, numero: n.numero_nfse, status: n.status }}
            mensagem={mensagemEnvio(modelo, { cliente_nome: f.cliente, numero_nfse: n.numero_nfse, numero_dps: n.numero_dps, competencia: f.competencia, valor_centavos: n.valor_centavos, chave_acesso: n.chave_acesso })}
            whatsapp={telefoneWhatsApp(f.telefone)} email={f.email} prazo={TEXTO_PRAZO_CANCELAMENTO}
            zap={zapOn ? { origem: "nota", nome: f.cliente, clienteId: f.cliente_id } : null}
          />
        )}
        {editar && viva && ["rejeitada", "erro"].includes(viva.status) && <BotaoEmitir faturaId={f.id} rotulo="Tentar novamente" classe="mini sec" />}
      </div>
      {erros.length > 0 && <ListaErros erros={erros} clienteId={f.cliente_id} />}
    </div>
  );
}

/** Itens do Inter no menu ⋯ da fatura: gerar (com confirmação), copiar Pix/linha, PDF e cancelar (com confirmação). */
function MenuInter({ f, c, voltar }: { f: Record<string, any>; c: { situacao: string; pix_copia_e_cola: string | null; linha_digitavel: string | null } | null; voltar: string }) {
  const viva = c && !["CANCELADO", "EXPIRADO", "FALHA_EMISSAO"].includes(c.situacao);
  if (!viva) {
    return (
      <form action={gerarCobrancaInterAcao}>
        <input type="hidden" name="id" value={f.id} /><input type="hidden" name="voltar" value={voltar} />
        <BotaoConfirmar rotulo="Gerar boleto com Pix no Inter…" classe="mini sec" perigo={false} titulo="Gerar boleto com Pix no Inter" confirmar="Gerar"
          texto={<>Vai criar no Banco Inter um boleto com Pix de <strong>{brl(f.valor_centavos)}</strong> para <strong>{f.cliente}</strong>,
            com vencimento em {dataBR(f.vencimento)}. Nada é enviado ao cliente: você copia o Pix ou baixa o PDF e manda.</>} />
      </form>
    );
  }
  return (
    <>
      {c.pix_copia_e_cola && (lerPix(c.pix_copia_e_cola).ok
        ? <Copiar texto={c.pix_copia_e_cola} rotulo="Copiar Pix do Inter" />
        : <span className="neg" title={lerPix(c.pix_copia_e_cola).problemas.join("; ")}>Pix do Inter não confere</span>)}
      {c.linha_digitavel && <Copiar texto={c.linha_digitavel} rotulo="Copiar linha digitável" />}
      {c.situacao !== "EM_PROCESSAMENTO" && <a href={`/inter/${f.id}/pdf`} target="_blank" rel="noopener noreferrer">Baixar boleto (PDF)</a>}
      {!["RECEBIDO", "MARCADO_RECEBIDO"].includes(c.situacao) && (
        <form action={cancelarCobrancaInterAcao}>
          <input type="hidden" name="id" value={f.id} /><input type="hidden" name="voltar" value={voltar} />
          <BotaoConfirmar rotulo="Cancelar no Inter…" titulo="Cancelar a cobrança no Inter" confirmar="Cancelar no Inter"
            texto={<>O boleto e o Pix de <strong>{f.cliente}</strong> deixam de valer no banco. A fatura continua pendente na Central.</>} />
        </form>
      )}
    </>
  );
}
