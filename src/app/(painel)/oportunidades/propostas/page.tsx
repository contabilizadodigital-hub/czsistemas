import Link from "next/link";
import { headers } from "next/headers";
import { BotaoConfirmar, BotaoJanela } from "@/components/acoes";
import { PedidoTexto } from "@/components/documentos";
import { Ajuda, Aviso } from "@/components/ui";
import { exigirLogin } from "@/lib/auth";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { lerConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { sistemaZapflow } from "@/lib/fechados";
import { prefixoLink, siteConectado, ultimaBusca } from "@/lib/links-publicos";
import { REGIMES_OBRIG } from "@/lib/obrigacoes";
import {
  NOME_CICLO, diasSemRetorno, etapaProposta, lerAssinatura, listaPropostas, mensagemContrato, mensagemLembreteContrato, mensagemProposta, planosDaCentral, podeConverter, proposta,
  tokensAssinatura, type LinhaProposta,
} from "@/lib/propostas";
import { pode } from "@/lib/usuarios";
import { brl, dataBR, hoje, plural } from "@/lib/util";
import {
  ajudaAtendidaAcao, atualizarContratoAcao, baixarContratoAcao, cancelarContratoAcao, cancelarPropostaAcao, confirmarAssinaturaAcao, converterPropostaAcao, criarPropostaAcao,
  buscarRespostasAcao, descartarContratoAcao, gerarContratoAcao, publicarPropostaAcao,
} from "../../acoes-propostas";
import { CampoDocumento } from "@/components/cadastro";

type SP = Promise<{ p?: string; ver?: string; nova?: string; msg?: string; lead?: string; nome?: string; documento?: string; telefone?: string; email?: string; plano?: string; valor?: string }>;

function tagEtapa(l: Pick<LinhaProposta, "status" | "contrato_status" | "vencida" | "contrato_recebido_em">): string {
  if (l.status === "convertida" || l.contrato_status === "assinado") return "ok";
  if (l.contrato_status === "pendente" && l.contrato_recebido_em) return "info";
  if (l.status === "aceita") return "warn";
  if (l.vencida || l.status === "recusada" || l.status === "cancelada") return "";
  return "";
}

/** Propostas: monta → manda o link → aceite → contrato (gov.br ou ZapSign) → assinado → cria o cliente. Tudo no clique. */
export default async function Propostas({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "financeiro.editar");
  const sp = await searchParams;
  const db = getDb();
  const hj = hoje();
  const todas = sp.ver === "todas";
  const lista = listaPropostas(db, hj, { encerradas: todas });
  const sel = sp.p ? proposta(db, Number(sp.p)) : null;
  const zap = Boolean(sistemaZapflow(db));
  const esc = lerConfig(db, "escritorio_nome");
  const assinatura = lerAssinatura(db);
  const govbr = assinatura.provedor === "govbr";
  const zapsign = !govbr && Boolean(tokensAssinatura(db)[assinatura.ambiente]);
  const podeGerar = govbr || zapsign;
  const h = await headers();
  const { prefixo } = prefixoLink(db, "p", `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`);
  const site = Boolean(siteConectado(db));
  const buscadoEm = site ? ultimaBusca(db) : null;
  const aberta = (st: string) => st === "aberta" || st === "aceita";
  const sistemas = db.prepare(`SELECT id, nome FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as { id: number; nome: string }[];
  const planos = planosDaCentral(db);
  const validade = new Date(Date.parse(`${hj}T00:00:00Z`) + 15 * 86_400_000).toISOString().slice(0, 10);
  const diaPadrao = lerConfig(db, "dia_vencimento_padrao");
  // vindo de "Fazer proposta" (lead fechado no ZapFlow): dados já preenchidos
  const pre = (k: keyof Awaited<SP>, max = 120) => String(sp[k] ?? "").slice(0, max);

  return (
    <>
      <Aviso msg={sp.msg} />

      {sel && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="barra">
            <h2 style={{ margin: 0 }}>Proposta · {sel.nome}</h2>
            <Link className="btn sec mini" href="/oportunidades/propostas">Fechar</Link>
          </div>
          <p className="muted" style={{ marginTop: 4 }}>
            {sel.plano} · {brl(sel.valor_centavos)} {NOME_CICLO[sel.ciclo]} · vence dia {sel.dia_vencimento} · vale até {dataBR(sel.valida_ate)}
            {" · "}<span className={`tag ${tagEtapa({ ...sel, vencida: sel.status === "aberta" && sel.valida_ate < hj })}`}>{etapaProposta(sel, hj)}</span>
          </p>
          {site && aberta(sel.status) && !sel.link_publicado_em && editar && (
            <form action={publicarPropostaAcao} className="aviso erro linha" style={{ alignItems: "center", justifyContent: "space-between" }}>
              <input type="hidden" name="id" value={sel.id} />
              <span>O link ainda não está no site: o cliente não conseguiria abrir.</span>
              <button className="mini" type="submit">Publicar no site</button>
            </form>
          )}
          {!site && aberta(sel.status) && <p className="muted" style={{ fontSize: 13, margin: "0 0 8px" }}>Sem o site conectado, o link só abre neste computador. <Link href="/integracoes">Conectar site</Link></p>}
          {sel.aceita_em && <p className="muted" style={{ margin: "0 0 8px", fontSize: 13 }}>Aceita pelo link em {dataBR(sel.aceita_em)} por “{sel.aceite_nome}”{sel.aceite_ip ? ` (IP ${sel.aceite_ip})` : ""}.</p>}

          {sel.status === "aberta" && (
            <PedidoTexto key={`p${sel.id}`} inicial={mensagemProposta(sel, `${prefixo}${sel.token_publico}`, esc)} telefone={telefoneWhatsApp(sel.telefone)}
              zap={zap ? { origem: "propostas", nome: sel.nome } : null} />
          )}

          {sel.status === "aceita" && editar && (
            <>
              {sel.contrato_ajuda_em && sel.contrato_status === "pendente" && !sel.contrato_recebido_em && (
                <form action={ajudaAtendidaAcao} className="aviso erro linha" style={{ alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                  <input type="hidden" name="id" value={sel.id} />
                  <span><strong>Pediu ajuda para assinar em {dataBR(sel.contrato_ajuda_em.slice(0, 10))}:</strong> {sel.contrato_ajuda_motivo}</span>
                  <button className="mini sec" type="submit">Já falei com o cliente</button>
                </form>
              )}
              {sel.contrato_status === "pendente" && (sel.contrato_link || (sel.contrato_provedor === "govbr" && !sel.contrato_recebido_em)) && (() => {
                const dias = diasSemRetorno(sel, hj) ?? 0;
                const lembrar = dias >= 2;
                return (
                  <>
                    {dias > 0 && <p className={lembrar ? "aviso" : "muted"} style={{ margin: "0 0 8px", fontSize: 13 }}>
                      Contrato gerado há {dias} dia{dias > 1 ? "s" : ""}, sem retorno do cliente.{lembrar ? " Mensagem de lembrete pronta abaixo." : ""}</p>}
                    <PedidoTexto key={`c${sel.id}${lembrar ? "l" : ""}`} telefone={telefoneWhatsApp(sel.telefone)} zap={zap ? { origem: "propostas", nome: sel.nome } : null}
                      inicial={lembrar ? mensagemLembreteContrato(sel, esc, `${prefixo}${sel.token_publico}`) : mensagemContrato(sel, esc, `${prefixo}${sel.token_publico}`)} />
                  </>
                );
              })()}

              {sel.contrato_provedor === "govbr" && sel.contrato_status === "pendente" && sel.contrato_recebido_em && (
                <div className={sel.contrato_mesmo_documento ? "aviso" : "aviso erro"} style={{ marginTop: 10 }}>
                  <strong>Contrato assinado recebido em {dataBR(sel.contrato_recebido_em)}.</strong>{" "}
                  {sel.contrato_mesmo_documento ? "O arquivo é o contrato gerado aqui, com a assinatura acrescentada." : "Atenção: o arquivo não começa com o contrato gerado aqui (pode ser outro documento)."}
                  <ol style={{ margin: "8px 0 0", paddingLeft: 20 }}>
                    <li><a href={`/oportunidades/propostas/contrato?id=${sel.id}&qual=assinado`}>Baixe o PDF assinado</a>.</li>
                    <li>Abra <a href="https://validar.iti.gov.br" target="_blank" rel="noreferrer">validar.iti.gov.br</a>, envie o arquivo e veja se a assinatura é válida e de {sel.aceite_nome ?? sel.nome}.</li>
                  </ol>
                  <div className="acoes" style={{ marginTop: 10 }}>
                    <form action={confirmarAssinaturaAcao} className="linha" style={{ alignItems: "center" }}><input type="hidden" name="id" value={sel.id} />
                      <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><input type="checkbox" name="conferi" value="sim" required /> Conferi no validar.iti.gov.br</label>
                      <BotaoConfirmar rotulo="Assinatura conferida" classe="" perigo={false} titulo="Confirmar assinatura" confirmar="Confirmar"
                        texto="Marca o contrato como assinado. Depois disso dá para criar o cliente." /></form>
                    <form action={descartarContratoAcao}><input type="hidden" name="id" value={sel.id} />
                      <BotaoConfirmar rotulo="Descartar e pedir de novo" classe="sec" titulo="Descartar arquivo" confirmar="Descartar"
                        texto="Apaga o arquivo recebido. O cliente pode enviar de novo pelo mesmo link." /></form>
                  </div>
                </div>
              )}

              <div className="acoes" style={{ marginTop: 10 }}>
                {podeGerar && (sel.contrato_status === null || sel.contrato_status === "cancelado") && (
                  <form action={gerarContratoAcao}><input type="hidden" name="id" value={sel.id} />
                    {govbr ? (
                      <BotaoConfirmar rotulo="Gerar contrato (gov.br)" classe="" perigo={false} titulo="Gerar contrato" confirmar="Gerar contrato"
                        texto={`Gera o PDF do contrato de ${sel.nome}. Nada é enviado: você manda o link, o cliente baixa, assina com a conta gov.br e devolve pelo mesmo link.`} />
                    ) : (
                      <BotaoConfirmar rotulo="Gerar contrato na ZapSign" classe="" perigo={false} titulo="Gerar contrato" confirmar="Gerar contrato"
                        texto={`Cria o contrato de ${sel.nome} na ZapSign (${assinatura.ambiente === "producao" ? "PRODUÇÃO, com validade" : "sandbox, teste"}). A ZapSign não envia nada: você manda o link depois.`} />
                    )}</form>
                )}
                {sel.contrato_provedor === "govbr" && (sel.contrato_status === "pendente" || sel.contrato_status === "assinado") && (
                  <a className="btn sec" href={`/oportunidades/propostas/contrato?id=${sel.id}&qual=original`} target="_blank" rel="noreferrer">Ver contrato (PDF)</a>
                )}
                {sel.contrato_provedor === "govbr" && sel.contrato_status === "assinado" && (
                  <a className="btn sec" href={`/oportunidades/propostas/contrato?id=${sel.id}&qual=assinado`}>Baixar contrato assinado</a>
                )}
                {sel.contrato_provedor === "govbr" && sel.contrato_status === "pendente" && (
                  <form action={cancelarContratoAcao}><input type="hidden" name="id" value={sel.id} />
                    <BotaoConfirmar rotulo="Cancelar contrato" classe="sec" titulo="Cancelar contrato" confirmar="Cancelar contrato"
                      texto="O link deixa de oferecer o contrato e de aceitar o envio. A proposta continua aceita: dá para gerar outro." /></form>
                )}
                {sel.contrato_provedor !== "govbr" && sel.contrato_status === "pendente" && (
                  <>
                    <form action={atualizarContratoAcao}><input type="hidden" name="id" value={sel.id} /><button className="sec" type="submit">Ver se já assinou</button></form>
                    <form action={cancelarContratoAcao}><input type="hidden" name="id" value={sel.id} /><input type="hidden" name="motivo" value="Cancelado pelo escritório" />
                      <BotaoConfirmar rotulo="Cancelar contrato" classe="sec" titulo="Cancelar contrato na ZapSign" confirmar="Cancelar contrato"
                        texto="O link de assinatura deixa de funcionar e a ZapSign marca o documento como recusado. Não dá para desfazer; a proposta continua aceita." /></form>
                  </>
                )}
                {sel.contrato_provedor !== "govbr" && sel.contrato_status === "assinado" && (
                  <form action={baixarContratoAcao}><input type="hidden" name="id" value={sel.id} /><button className="sec" type="submit">Abrir contrato assinado ↗</button></form>
                )}
                {!podeGerar && sel.contrato_status === null && (
                  <span className="muted" style={{ fontSize: 13 }}>Para gerar o contrato para assinatura, conecte a ZapSign em <Link href="/configuracoes#assinatura">Configurações</Link>.</span>
                )}
              </div>

              {podeConverter(sel) && (
                <form action={converterPropostaAcao} className="linha" style={{ marginTop: 14, alignItems: "center" }}>
                  <input type="hidden" name="id" value={sel.id} />
                  <label>Início da assinatura<input type="date" name="inicio" defaultValue={hj} /></label>
                  {sel.regime && <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><input type="checkbox" name="obrigacoes" value="1" defaultChecked /> Marcar as obrigações do regime</label>}
                  <BotaoConfirmar rotulo="Criar cliente, assinatura e boas-vindas" classe="" perigo={false} titulo="Criar cliente" confirmar="Criar"
                    texto={`Cadastra ${sel.nome}${sel.documento ? " (ou usa o cliente com o mesmo CPF/CNPJ)" : ""}, a assinatura de ${brl(sel.valor_centavos)} ${NOME_CICLO[sel.ciclo]} e o checklist de boas-vindas. Nada é enviado ao cliente.`} />
                </form>
              )}
            </>
          )}

          {sel.status === "convertida" && sel.cliente_id && <p style={{ margin: 0 }}><Link href={`/clientes?id=${sel.cliente_id}`}>Abrir a ficha do cliente →</Link></p>}

          {editar && ["aberta", "aceita"].includes(sel.status) && sel.contrato_status !== "pendente" && sel.contrato_status !== "assinado" && (
            <form action={cancelarPropostaAcao} style={{ marginTop: 12 }}><input type="hidden" name="id" value={sel.id} />
              <BotaoConfirmar rotulo="Cancelar proposta" classe="mini sec" titulo="Cancelar proposta" confirmar="Cancelar proposta" texto="O link deixa de aceitar e a proposta sai da lista." /></form>
          )}
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="barra" style={{ marginBottom: 8 }}>
          <div className="acoes">
            <div className="alternar">
              <Link className={!todas ? "ativa" : ""} href="/oportunidades/propostas">Em andamento</Link>
              <Link className={todas ? "ativa" : ""} href="/oportunidades/propostas?ver=todas">Todas</Link>
            </div>
            <Ajuda texto="Você manda o link; o interessado aceita pela página da proposta. Com o aceite, gere o contrato: o cliente assina pelo gov.br (gratuito) e devolve pelo link. Conferido, crie o cliente com um clique." />
          </div>
        {editar && <BotaoJanela key={sp.nova || sp.lead || "x"} aberta={Boolean(sp.nova || sp.lead)} rotulo="+ Nova proposta" titulo={sp.lead ? `Nova proposta · dados do ${sp.lead.startsWith("wa:") ? "WhatsApp" : "ZapFlow"}` : "Nova proposta"} classe="" largura={860}>
          <datalist id="planos">{planos.map((p) => <option key={p.plano} value={p.plano}>{`${brl(p.valor_centavos)} · ${plural(p.clientes, "cliente")}`}</option>)}</datalist>
          <form action={criarPropostaAcao} >
           <div className="linha campos">
            {sp.lead && <input type="hidden" name="lead" value={pre("lead", 80)} />}
            <label style={{ minWidth: 220 }}>Nome / razão social<input name="nome" required maxLength={120} defaultValue={pre("nome")} /></label>
            <CampoDocumento defaultValue={pre("documento", 20)} />
            <label>WhatsApp<input name="telefone" inputMode="tel" maxLength={30} defaultValue={pre("telefone", 30)} /></label>
            <label>E-mail<input type="email" name="email" maxLength={120} defaultValue={pre("email")} /></label>
            <label>Regime<select name="regime" defaultValue=""><option value="">—</option>{Object.entries(REGIMES_OBRIG).map(([k, r]) => <option key={k} value={k}>{r}</option>)}</select></label>
            {sistemas.length > 1 ? (
              <label>Sistema<select name="sistema_id" defaultValue={sistemas[0]?.id}>{sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}</select></label>
            ) : <input type="hidden" name="sistema_id" value={sistemas[0]?.id ?? ""} />}
            <label>Plano <Ajuda texto="Os planos que você já cobra aparecem como sugestão, com o valor mais comum." /><input name="plano" list="planos" required maxLength={80} defaultValue={pre("plano", 80)} /></label>
            <label>Valor (R$)<input name="valor" required inputMode="decimal" placeholder="0,00" style={{ width: 110 }} defaultValue={pre("valor", 15)} /></label>
            <label>Ciclo<select name="ciclo" defaultValue="mensal"><option value="mensal">Mensal</option><option value="trimestral">Trimestral</option><option value="anual">Anual</option></select></label>
            <label>Dia de vencimento<input type="number" name="dia_vencimento" min={1} max={28} defaultValue={diaPadrao} style={{ width: 80 }} /></label>
            <label>Vale até<input type="date" name="valida_ate" required defaultValue={validade} /></label>
            <label style={{ flexBasis: "100%" }}>O que está incluído<textarea name="escopo" rows={3} maxLength={4000} placeholder="ex.: contabilidade, fiscal e folha até 3 funcionários" /></label>
           </div>
            <div className="acoes janela-pe"><button type="submit">Criar proposta</button></div>
          </form>
        </BotaoJanela>}
        </div>
        {site && (
          <form action={buscarRespostasAcao} className="linha" style={{ alignItems: "center", gap: 8, margin: "0 0 8px" }}>
            <span className="muted" style={{ fontSize: 13 }}>Respostas do site {buscadoEm ? `buscadas em ${dataBR(buscadoEm)} ${buscadoEm.slice(11, 16)}` : "ainda não buscadas"}</span>
            <Ajuda texto="Aceites, recusas e contratos assinados ficam no site até a Central buscar. A sincronização busca sozinha; este botão busca agora." />
            <button className="mini sec" type="submit">Buscar agora</button>
          </form>
        )}
        {lista.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhuma proposta {todas ? "" : "em andamento"}.</p> : (
          <div className="tabela"><table>
            <thead><tr><th>Data</th><th>Interessado</th><th>Plano</th><th className="num">Valor</th><th>Vale até</th><th>Situação</th><th /></tr></thead>
            <tbody>{lista.map((l) => (
              <tr key={l.id}>
                <td>{dataBR(l.criado_em)}</td>
                <td>{l.nome}</td>
                <td>{l.plano}</td>
                <td className="num">{brl(l.valor_centavos)} <span className="muted" style={{ fontSize: 12 }}>{NOME_CICLO[l.ciclo]}</span></td>
                <td>{dataBR(l.valida_ate)}</td>
                <td><span className={`tag ${tagEtapa(l)}`}>{l.etapa}</span></td>
                <td><Link className="btn mini sec" href={`/oportunidades/propostas?p=${l.id}`}>Abrir</Link></td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
