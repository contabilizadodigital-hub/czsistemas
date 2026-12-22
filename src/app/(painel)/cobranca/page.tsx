import { BotaoJanela } from "@/components/acoes";
import Link from "next/link";
import { cobrancasPorFatura } from "@/lib/inter/servico";
import { sistemaZapflow } from "@/lib/fechados";
import { exigirLogin } from "@/lib/auth";
import { lerPix } from "@/lib/pix";
import { historicoContatos, listaParaCobrar, montarMensagem, pixCopiaECola, telefoneWhatsApp, type ItemCobranca } from "@/lib/cobranca";
import { todasConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { pode, temEquipe } from "@/lib/usuarios";
import { brl, dataBR, hoje, plural, nomeMes } from "@/lib/util";
import { AcaoStatus, Aviso, Kpi, Tag } from "@/components/ui";
import { Copiar, Mensagem } from "@/components/cobranca";
import { CampoTelefone } from "@/components/cadastro";
import { mascaraTelefone } from "@/lib/formatos";
import { registrarCobranca, salvarConfigCobranca, salvarTelefone, statusFatura } from "../acoes";

type SP = Promise<{ filtro?: string; f?: string; msg?: string }>;

const FILTROS: [string, string][] = [["", "Todas"], ["atraso", "Em atraso"], ["hoje", "Vencem hoje"], ["lembrete", "Próximos dias"], ["sem_contato", "Sem contato"]];
const CANAIS: [string, string][] = [["whatsapp", "WhatsApp"], ["telefone", "Ligação"], ["email", "E-mail"], ["pessoalmente", "Pessoalmente"]];

function quando(i: ItemCobranca) {
  if (i.dias > 0) return <span className="neg nq">{plural(i.dias, "dia")} de atraso</span>;
  if (i.dias === 0) return <span>vence hoje</span>;
  return <span className="muted">em {plural(-i.dias, "dia")}</span>;
}

/**
 * Cobrança manual: a lista do que vence e do que está atrasado, com a mensagem e o Pix prontos.
 * Nada é enviado, gerado no banco ou baixado sozinho. A pessoa revisa, envia pelo WhatsApp
 * e registra o contato; a baixa continua sendo dada à mão quando o dinheiro cai.
 */
export default async function Cobranca({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "financeiro.editar");
  const sp = await searchParams;
  const db = getDb();
  /** Boleto do Inter pronto (com linha digitável) e em aberto: pode ir anexado na mensagem do ZapFlow. */
  const boletoInter = (id: number) => { const c = cobrancasPorFatura(db, [id]).get(id); return !!c?.linha_digitavel && ["A_RECEBER", "ATRASADO"].includes(c.situacao); };
  const cfg = todasConfig(db);
  const equipe = temEquipe(db);
  const d = hoje();
  const todos = listaParaCobrar(db, d, cfg.cobranca_dias_antes);

  const filtro = sp.filtro ?? "";
  const lista = todos.filter((i) => !filtro || (filtro === "sem_contato" ? i.contatos === 0 && i.situacao !== "lembrete" : i.situacao === filtro));
  const soma = (fn: (i: ItemCobranca) => boolean) => todos.filter(fn).reduce((t, i) => t + i.valor_centavos, 0);
  const qtd = (fn: (i: ItemCobranca) => boolean) => todos.filter(fn).length;
  const voltar = `/cobranca${filtro ? `?filtro=${filtro}` : ""}`;
  const qs = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams(filtro ? { filtro } : {});
    for (const [k, v] of Object.entries(extra)) v ? p.set(k, v) : p.delete(k);
    const s = p.toString();
    return `/cobranca${s ? `?${s}` : ""}`;
  };

  const temPix = !!cfg.pix_chave.trim();
  const sel = sp.f ? todos.find((i) => String(i.id) === sp.f) : undefined;
  let pix: string | null = null;
  let erroPix: string | null = null;
  if (sel && temPix) {
    try { pix = pixCopiaECola({ chave: cfg.pix_chave, nome: cfg.pix_nome, cidade: cfg.pix_cidade, valorCentavos: sel.valor_centavos, txid: `FAT${sel.id}` }); }
    catch (e) { erroPix = (e as Error).message; }
  }
  const lido = pix ? lerPix(pix) : null;

  return (
    <>
      <h1>Cobrança</h1>
      <p className="sub">O que está atrasado ou vence em até {plural(cfg.cobranca_dias_antes, "dia")}. A baixa é sua, quando o pagamento cair.      </p>
      <Aviso msg={sp.msg} />

      <div className="grid kpis">
        <Kpi rot="Em atraso" val={brl(soma((i) => i.situacao === "atraso"))} det={`${plural(qtd((i) => i.situacao === "atraso"), "fatura")}`} tom="neg" />
        <Kpi rot="Vencem hoje" val={brl(soma((i) => i.situacao === "hoje"))} det={`${plural(qtd((i) => i.situacao === "hoje"), "fatura")}`} />
        <Kpi rot={`Próximos ${plural(cfg.cobranca_dias_antes, "dia")}`} val={brl(soma((i) => i.situacao === "lembrete"))} det={`${plural(qtd((i) => i.situacao === "lembrete"), "fatura")}`} />
        <Kpi rot="Vencidas sem contato" val={String(qtd((i) => i.situacao !== "lembrete" && i.contatos === 0))} det="nenhum contato registrado" />
      </div>

      {sel && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="barra" style={{ marginBottom: 8 }}>
            <div>
              <h2 style={{ marginBottom: 2 }}>Cobrar {sel.cliente}</h2>
              <p className="muted" style={{ margin: 0 }}>{sel.descricao} · {brl(sel.valor_centavos)} · vencimento {dataBR(sel.vencimento)} · {quando(sel)}</p>
            </div>
            <Link className="btn sec" href={qs({ f: undefined })}>Fechar</Link>
          </div>
          <div className="grid duas">
            <div>
              <Mensagem
                inicial={sel.situacao}
                telefone={telefoneWhatsApp(sel.telefone)}
                zap={sistemaZapflow(db) ? {
                  origem: "cobranca", nome: sel.cliente, clienteId: sel.cliente_id, faturaId: sel.id,
                  anexo: boletoInter(sel.id) ? { tipo: "boleto", id: sel.id, rotulo: "o boleto com Pix do Inter" } : null,
                } : null}
                textos={{
                  lembrete: montarMensagem(cfg.cobranca_modelos.lembrete, sel, pix),
                  hoje: montarMensagem(cfg.cobranca_modelos.hoje, sel, pix),
                  atraso: montarMensagem(cfg.cobranca_modelos.atraso, sel, pix),
                }}
              />
            </div>
            <div className="campo" style={{ gap: 14 }}>
              {(() => {
                const ci = cobrancasPorFatura(db, [sel.id]).get(sel.id);
                if (!ci || !["A_RECEBER", "ATRASADO", "EM_PROCESSAMENTO"].includes(ci.situacao)) return null;
                return (
                  <div>
                    <h2>Boleto com Pix do Inter</h2>
                    {ci.pix_copia_e_cola && !lerPix(ci.pix_copia_e_cola).ok ? (
                      <p className="aviso erro">Código do Inter não confere ({lerPix(ci.pix_copia_e_cola).problemas[0]}). Não envie: use o boleto (PDF) ou gere o Pix pela chave.</p>
                    ) : ci.pix_copia_e_cola ? <>
                      <textarea readOnly rows={4} value={ci.pix_copia_e_cola} style={{ width: "100%", fontFamily: "monospace", fontSize: 13 }} />
                      <div className="acoes" style={{ marginTop: 6 }}>
                        <Copiar texto={ci.pix_copia_e_cola} rotulo="Copiar Pix do Inter" />
                        {ci.linha_digitavel && <Copiar texto={ci.linha_digitavel} rotulo="Copiar linha digitável" />}
                        <a className="btn sec mini" href={`/inter/${sel.id}/pdf`} target="_blank" rel="noopener noreferrer">Boleto (PDF)</a>
                      </div>
                      <p className="muted" style={{ marginBottom: 0 }}>Pago por aqui, o Inter confirma: use “Buscar pagamentos no Inter” no Faturamento e dê a baixa.</p>
                    </> : <p className="muted">O Inter ainda está gerando. Use “Buscar pagamentos no Inter” no Faturamento em instantes.</p>}
                  </div>
                );
              })()}
              <div>
                <h2>Pix copia e cola</h2>
                {pix ? (<>
                  <textarea readOnly rows={4} value={pix} style={{ width: "100%", fontFamily: "monospace", fontSize: 13 }} />
                  <div className="acoes" style={{ marginTop: 6 }}><Copiar texto={pix} rotulo="Copiar Pix" /></div>
                  {lido && <p className="muted" style={{ margin: "6px 0 0" }}>Confira: chave {lido.chave} · {lido.valorCentavos ? brl(lido.valorCentavos) : "valor aberto"} · {lido.nome}</p>}
                  <p className="muted" style={{ marginBottom: 0 }}>Código com o valor desta fatura. Ele já vai no fim da mensagem. O pagamento não é conferido sozinho: dê a baixa quando cair na conta.</p>
                </>) : erroPix ? <p className="aviso erro">Pix não gerado: {erroPix} Corrija em “Configurações da cobrança”.</p>
                : <p className="muted">Cadastre a chave Pix em “Configurações da cobrança”, no fim da página, para o código aparecer aqui e na mensagem.</p>}
              </div>
              {editar && (<>
                <div>
                  <h2>Registrar contato</h2>
                  <form action={registrarCobranca} className="linha">
                    <input type="hidden" name="id" value={sel.id} />
                    <input type="hidden" name="voltar" value={qs({})} />
                    <label>Como<select name="canal" defaultValue="whatsapp">{CANAIS.map(([k, r]) => <option key={k} value={k}>{r}</option>)}</select></label>
                    <label style={{ flex: 1 }}>Observação<input name="observacao" placeholder="Ex.: prometeu pagar sexta" /></label>
                    <button type="submit">Registrar</button>
                  </form>
                </div>
                <div>
                  <h2>Pagamento recebido?</h2>
                  <AcaoStatus action={statusFatura} id={sel.id} status="paga" rotulo="Dar baixa" voltar={qs({ f: undefined })}>
                    <select name="forma_pagamento" defaultValue="pix" aria-label="Forma de pagamento">
                      <option value="pix">Pix</option><option value="boleto">Boleto</option><option value="cartao">Cartão</option><option value="transferencia">Transf.</option><option value="dinheiro">Dinheiro</option>
                    </select>
                  </AcaoStatus>
                </div>
              </>)}
              <div>
                <h2>Contatos registrados</h2>
                {(() => {
                  const h = historicoContatos(db, sel.id);
                  if (h.length === 0) return <p className="muted" style={{ margin: 0 }}>Nenhum ainda.</p>;
                  return <ul style={{ margin: 0, paddingLeft: 18 }}>{h.map((c, k) => (
                    <li key={k}>{dataBR(c.criado_em)} {c.criado_em.slice(11, 16)} · {CANAIS.find(([x]) => x === c.canal)?.[1] ?? c.canal}
                      {equipe && c.usuario_nome ? ` · ${c.usuario_nome}` : ""}{c.observacao ? ` — ${c.observacao}` : ""}</li>
                  ))}</ul>;
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="abas">
          {FILTROS.map(([k, r]) => (
            <Link key={k} className={filtro === k ? "ativa" : ""} href={k ? `/cobranca?filtro=${k}` : "/cobranca"}>{r}</Link>
          ))}
        </div>
        <div className="tabela"><table>
          <thead><tr><th>Cliente</th><th>Fatura</th><th>Vencimento</th><th>Situação</th><th className="num">Valor</th><th>Último contato</th><th></th></tr></thead>
          <tbody>
            {lista.length === 0 && <tr><td colSpan={7} className="muted">Nada para cobrar aqui. 🎉</td></tr>}
            {lista.map((i) => (
              <tr key={i.id} style={sel?.id === i.id ? { background: "var(--primary-weak)" } : undefined}>
                <td>
                  <Link href={`/clientes?id=${i.cliente_id}`}>{i.cliente}</Link>
                  {i.telefone && telefoneWhatsApp(i.telefone)
                    ? <div className="muted">{mascaraTelefone(i.telefone)}</div>
                    : editar
                      ? <div><BotaoJanela rotulo="+ WhatsApp" titulo={`WhatsApp de ${i.cliente}`} classe="link">
                          <form action={salvarTelefone}>
                            <input type="hidden" name="cliente_id" value={i.cliente_id} />
                            <input type="hidden" name="voltar" value={voltar} />
                            <CampoTelefone defaultValue={i.telefone} autoFocus />
                            <div className="acoes janela-pe"><button type="submit">Salvar</button></div>
                          </form>
                        </BotaoJanela></div>
                      : <div className="muted">sem WhatsApp</div>}
                </td>
                <td>{i.descricao}<div className="muted"><span className="dot" style={{ background: i.cor }} />{i.sistema.split(" (")[0]} · {nomeMes(i.competencia)}</div></td>
                <td>{dataBR(i.vencimento)}<div>{quando(i)}</div></td>
                <td><Tag s={i.situacao === "atraso" ? "atrasada" : "pendente"} /></td>
                <td className="num">{brl(i.valor_centavos)}</td>
                <td>{i.ultimo_contato
                  ? <>{dataBR(i.ultimo_contato)}<div className="muted">{plural(i.contatos, "contato")}{i.ultimo_por ? ` · ${i.ultimo_por}` : ""}</div></>
                  : <span className="muted">nenhum</span>}</td>
                <td className="col-acao"><Link className="btn mini" href={qs({ f: String(i.id) })}>{editar ? "Cobrar" : "Ver mensagem"}</Link></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>

      {editar && (
        <details className="card">
          <summary><h2 style={{ display: "inline" }}>Configurações da cobrança</h2></summary>
          <form action={salvarConfigCobranca} style={{ marginTop: 12, display: "grid", gap: 12 }}>
            <div className="linha" style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <label className="campo">Chave Pix<input name="pix_chave" defaultValue={cfg.pix_chave} placeholder="CNPJ, e-mail, telefone ou chave aleatória" size={34} /></label>
              <label className="campo">Nome do recebedor<input name="pix_nome" defaultValue={cfg.pix_nome} placeholder="Como aparece no banco" /></label>
              <label className="campo">Cidade<input name="pix_cidade" defaultValue={cfg.pix_cidade} size={14} /></label>
              <label className="campo">Mostrar o que vence nos próximos (dias)<input name="dias_antes" type="number" min={0} max={30} defaultValue={cfg.cobranca_dias_antes} size={4} /></label>
            </div>
            <p className="muted" style={{ margin: 0 }}>
              Marcadores que você pode usar nas mensagens: {"{nome}"} (primeiro nome de pessoa física; nome completo de empresa), {"{cliente}"} (nome completo), {"{descricao}"}, {"{valor}"},
              {" {vencimento}"}, {"{dias}"} (dias de atraso), {"{competencia}"} e {"{pix}"} (o código Pix, se houver chave).
            </p>
            <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
              <label className="campo">Lembrete (antes do vencimento)<textarea name="modelo_lembrete" rows={7} defaultValue={cfg.cobranca_modelos.lembrete} /></label>
              <label className="campo">Vence hoje<textarea name="modelo_hoje" rows={7} defaultValue={cfg.cobranca_modelos.hoje} /></label>
              <label className="campo">Em atraso<textarea name="modelo_atraso" rows={7} defaultValue={cfg.cobranca_modelos.atraso} /></label>
            </div>
            <div><button type="submit">Salvar</button> <span className="muted">Deixe um modelo em branco para voltar ao texto padrão.</span></div>
          </form>
        </details>
      )}
    </>
  );
}
