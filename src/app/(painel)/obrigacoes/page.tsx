import Link from "next/link";
import { BotaoConfirmar, BotaoJanela } from "@/components/acoes";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { naAreaOuGeral } from "@/lib/financeiro";
import {
  atrasadasAntesDe, competenciaComPrazoEm, nomeCompetencia, prazoDe, REGIMES_OBRIG, STATUS_TAREFA, tarefasDoMes, tipos,
  type StatusTarefa, type Tarefa,
} from "@/lib/obrigacoes";
import { AJUSTES, lerAjuste, prazosDiferentes } from "@/lib/prazos";
import { pode, temEquipe } from "@/lib/usuarios";
import { dataBR, hoje, mesAtual, nomeMes, somarMeses, plural } from "@/lib/util";
import { Ajuda, Aviso, Kpi, SeletorMes } from "@/components/ui";
import { excluirTarefa, gerarTarefas, salvarObrigacoesCliente, salvarTarefa, salvarTipo, statusTarefa, usarPrazosOficiaisAcao } from "../acoes-obrigacoes";
import { AbaVencimentos } from "./vencimentos";
import { AbaGuias } from "./guias";
import { AbaGoverno } from "./governo";
import { AbaFechamento } from "./fechamento";

type SP = Promise<{ mes?: string; aba?: string; t?: string; resp?: string; ver?: string; tipo?: string; g?: string; nova?: string; caixas?: string; msg?: string }>;

// abas principais; dentro de Tarefas (Quadro/Lista) e Cadastro (Por cliente/Prazos) há uma escolha pequena
const ABAS: [string, string][] = [["", "Tarefas"], ["fechamento", "Fechamento"], ["guias", "Guias"], ["governo", "Caixas do governo"], ["vencimentos", "Vencimentos"], ["clientes", "Cadastro"]];
const MAE: Record<string, string> = { lista: "", tipos: "clientes" };
const CLASSE: Record<StatusTarefa, string> = { pendente: "warn", andamento: "info", concluida: "ok", dispensada: "" };

function Situacao({ t }: { t: Tarefa }) {
  const cls = t.atrasada ? "bad" : CLASSE[t.status];
  const rot = t.status === "concluida" && t.entrega === "entregue" ? "Entregue"
    : t.atrasada ? "Atrasada" : t.status === "andamento" && t.entrega === "pronta" ? "Pronta para transmitir"
    : t.status === "andamento" && t.guia ? "Guia gerada" : STATUS_TAREFA[t.status];
  return <span className={`tag ${cls}`}>{rot}</span>;
}

/**
 * Quadro de obrigações por cliente. Manual: você cadastra quais obrigações cada cliente tem,
 * gera as tarefas do mês com um clique e marca o andamento. Nada é transmitido ou concluído sozinho.
 */
export default async function Obrigacoes({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("obrigacoes.ver");
  const editar = pode(u, "obrigacoes.editar");
  const sp = await searchParams;
  const mes = /^\d{4}-\d{2}$/.test(sp.mes ?? "") ? sp.mes! : mesAtual();
  const aba = sp.aba ?? "";
  const d = hoje();
  const db = getDb();

  const todas = tarefasDoMes(db, mes, d);
  const resp = temEquipe(db) ? (sp.resp ?? "") : "";
  const ver = sp.ver ?? "abertas";
  const filtradas = todas.filter((t) =>
    (!resp || (resp === "eu" ? t.responsavel_id === u.id : resp === "ninguem" ? !t.responsavel_id : String(t.responsavel_id) === resp)) &&
    (ver === "todas" || (ver === "abertas" ? t.status === "pendente" || t.status === "andamento" : ver === "atrasadas" ? t.atrasada : t.status === ver)));
  const esquecidas = atrasadasAntesDe(db, mes);
  const semana = new Date(Date.parse(d + "T00:00:00Z") + 7 * 86400000).toISOString().slice(0, 10);
  const usuarios = db.prepare(`SELECT id, nome FROM usuarios WHERE ativo = 1 ORDER BY nome`).all() as { id: number; nome: string }[];
  const equipe = temEquipe(db);
  const sel = sp.t ? todas.find((t) => String(t.id) === sp.t) : undefined;

  const qs = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams({ mes, ...(aba ? { aba } : {}), ...(resp ? { resp } : {}), ...(ver !== "abertas" ? { ver } : {}) });
    for (const [k, v] of Object.entries(extra)) v ? p.set(k, v) : p.delete(k);
    return `/obrigacoes?${p}`;
  };
  const aqui = qs({ t: sp.t });

  const concluidas = todas.filter((t) => t.status === "concluida" || t.status === "dispensada").length;

  return (
    <>
      <div className="barra">
        <div>
          <h1>Obrigações</h1>
          <p className="sub" style={{ margin: 0 }}>{aba === "vencimentos" ? "Certificados, procurações, alvarás, certidões e contratos por data." : aba === "guias" ? "Guias em PDF: a Central lê, você confere e manda." : aba === "governo" ? "Caixas postais do e-CAC, DTE e prefeitura: você confere no portal e registra aqui." : aba === "fechamento" ? `Fechamento da competência ${nomeMes(somarMeses(mes, -1))}: onde cada cliente está.` : aba === "clientes" ? "O que cada cliente tem que entregar." : aba === "tipos" ? "Quando cada obrigação vence." : `O que vence em ${nomeMes(mes)}.`}</p>
        </div>
        {aba !== "vencimentos" && aba !== "governo" && aba !== "clientes" && <SeletorMes caminho="/obrigacoes" competencia={mes} nome="mes" rotulo="Mês do prazo" manter={{ aba, resp: resp ? String(resp) : undefined, ver: ver !== "abertas" ? ver : undefined }} />}
      </div>
      <Aviso msg={sp.msg} />

      <div className="abas">
        {ABAS.map(([k, r]) => <Link key={k} className={(MAE[aba] ?? aba) === k ? "ativa" : ""} href={k === "vencimentos" ? "/obrigacoes?aba=vencimentos" : k ? `/obrigacoes?mes=${mes}&aba=${k}` : `/obrigacoes?mes=${mes}`}>{r}</Link>)}
      </div>

      {(aba === "" || aba === "lista") && (todas.length > 0 || esquecidas > 0) && <div className="grid kpis">
        <Kpi rot="Tarefas no mês" val={String(todas.length)} det={`${concluidas} de ${todas.length} resolvidas`} />
        <Kpi rot="Em aberto" val={String(todas.length - concluidas)} det={todas.length ? `${Math.round((concluidas / todas.length) * 100)}% concluído` : "—"} />
        <Kpi rot="Atrasadas" val={String(todas.filter((t) => t.atrasada).length)} tom={todas.some((t) => t.atrasada) ? "neg" : undefined} det="prazo passou e não foi concluída" />
        <Kpi rot="Vencem em 7 dias" val={String(todas.filter((t) => !t.atrasada && (t.status === "pendente" || t.status === "andamento") && t.prazo <= semana).length)} />
        {esquecidas > 0 && <Kpi rot="Abertas de meses anteriores" val={String(esquecidas)} tom="neg" det="volte aos meses anteriores para ver" />}
      </div>}

      {(aba === "" || aba === "lista") && (<>
        {sel && <PainelTarefa t={sel} editar={editar} equipe={equipe} usuarios={usuarios} voltar={aqui} fechar={qs({ t: undefined })} />}

        <div className="card" style={{ marginBottom: 16 }}>
          <div className="barra" style={{ marginBottom: 8 }}>
            {equipe ? <div className="abas" style={{ margin: 0 }}>
              {[["", "Todos"], ["eu", "Minhas"], ["ninguem", "Sem responsável"], ...usuarios.filter((x) => x.id !== u.id).map((x) => [String(x.id), x.nome.split(" ")[0]])].map(([k, r]) => (
                <Link key={k} className={resp === k ? "ativa" : ""} href={qs({ resp: k || undefined, t: undefined })}>{r}</Link>
              ))}
            </div> : null}
            <div className="abas" style={{ margin: 0 }}>
              {[["abertas", "Em aberto"], ["atrasadas", "Atrasadas"], ["concluida", "Concluídas"], ["todas", "Todas"]].map(([k, r]) => (
                <Link key={k} className={ver === k ? "ativa" : ""} href={qs({ ver: k === "abertas" ? undefined : k, t: undefined })}>{r}</Link>
              ))}
            </div>
            <div className="acoes">
              <div className="alternar">{[["", "Quadro"], ["lista", "Lista"]].map(([k, r]) => <Link key={k} className={aba === k ? "ativa" : ""} href={qs({ aba: k || undefined, t: undefined })}>{r}</Link>)}</div>
              {editar && <form action={gerarTarefas}>
                <input type="hidden" name="mes" value={mes} />
                <button type="submit" className={todas.length ? "sec" : ""} title="Cria as tarefas do mês conforme o Cadastro. Pode repetir: não duplica nem muda as que já existem.">Gerar tarefas de {nomeMes(mes)}</button>
              </form>}
            </div>
          </div>
          {todas.length === 0
            ? <p className="muted">Nenhuma tarefa com prazo em {nomeMes(mes)}. {editar ? "Marque as obrigações de cada cliente em Cadastro e clique em “Gerar tarefas”." : ""}</p>
            : aba === "" ? <Quadro equipe={equipe} tarefas={filtradas} link={(id) => qs({ t: String(id) })} selecionada={sel?.id} />
              : <Lista equipe={equipe} tarefas={filtradas} editar={editar} link={(id) => qs({ t: String(id) })} voltar={aqui} />}
        </div>
      </>)}

      {(aba === "clientes" || aba === "tipos") && <div className="alternar" style={{ marginBottom: 12 }}>
        {[["clientes", "Por cliente"], ["tipos", "Prazos"]].map(([k, r]) => <Link key={k} className={aba === k ? "ativa" : ""} href={`/obrigacoes?mes=${mes}&aba=${k}`}>{r}</Link>)}
      </div>}
      {aba === "clientes" && <AbaClientes editar={editar} />}
      {aba === "tipos" && <AbaTipos editar={editar} mes={mes} />}
      {aba === "governo" && <AbaGoverno editar={editar} ver={sp.ver} nova={sp.nova === "1"} todasCaixas={sp.caixas === "todas"} />}
      {aba === "fechamento" && <AbaFechamento editar={editar} mes={mes} ver={sp.ver} />}
      {aba === "guias" && <AbaGuias editar={editar} mes={mes} g={sp.g} />}
      {aba === "vencimentos" && <AbaVencimentos editar={editar} tipo={sp.tipo} ver={sp.ver} />}
    </>
  );
}

/* ------------------------------------------------------------------ */

function Quadro({ tarefas, link, selecionada, equipe }: { equipe: boolean; tarefas: Tarefa[]; link: (id: number) => string; selecionada?: number }) {
  if (tarefas.length === 0) return <p className="muted">Nada com esse filtro.</p>;
  const colunas = [...new Map(tarefas.map((t) => [t.tipo_id, t.sigla])).entries()];
  const clientes = [...new Map(tarefas.map((t) => [t.cliente_id, t.cliente])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const mapa = new Map(tarefas.map((t) => [`${t.cliente_id}:${t.tipo_id}`, t]));
  return (
    <div className="tabela"><table>
      <thead><tr><th>Cliente</th>{colunas.map(([id, s]) => <th key={id}>{s}</th>)}</tr></thead>
      <tbody>
        {clientes.map(([cid, nome]) => (
          <tr key={cid}>
            <td>{nome}</td>
            {colunas.map(([tid]) => {
              const t = mapa.get(`${cid}:${tid}`);
              if (!t) return <td key={tid} className="muted">—</td>;
              return (
                <td key={tid} style={t.id === selecionada ? { background: "var(--primary-weak)" } : undefined}>
                  <Link href={link(t.id)} title={`${t.tipo} · ${nomeCompetencia(t.competencia)}`}><Situacao t={t} /></Link>
                  <div className="muted">{dataBR(t.prazo).slice(0, 5)}{equipe && t.responsavel ? ` · ${t.responsavel.split(" ")[0]}` : ""}</div>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

function Lista({ tarefas, editar, link, voltar, equipe }: { equipe: boolean; tarefas: Tarefa[]; editar: boolean; link: (id: number) => string; voltar: string }) {
  if (tarefas.length === 0) return <p className="muted">Nada com esse filtro.</p>;
  const botao = (t: Tarefa, status: StatusTarefa, rotulo: string, classe = "mini") => (
    <form action={statusTarefa}>
      <input type="hidden" name="id" value={t.id} /><input type="hidden" name="status" value={status} /><input type="hidden" name="voltar" value={voltar} />
      <button className={classe} type="submit">{rotulo}</button>
    </form>
  );
  return (
    <div className="tabela"><table>
      <thead><tr><th>Prazo</th><th>Cliente</th><th>Obrigação</th><th>Competência</th>{equipe && <th>Responsável</th>}<th>Situação</th><th></th></tr></thead>
      <tbody>
        {tarefas.map((t) => (
          <tr key={t.id}>
            <td>{dataBR(t.prazo)}</td>
            <td>{t.cliente}</td>
            <td>{t.sigla}<div className="muted">{t.tipo}</div></td>
            <td>{nomeCompetencia(t.competencia)}</td>
            {equipe && <td>{t.responsavel ?? <span className="muted">—</span>}</td>}
            <td><Situacao t={t} />{equipe && t.status === "concluida" && t.concluida_por && <div className="muted">{t.concluida_por}</div>}
              {t.observacao && <div className="muted">{t.observacao}</div>}</td>
            <td><div className="acoes">
              {editar && t.status === "pendente" && botao(t, "andamento", "Iniciar", "mini sec")}
              {editar && (t.status === "pendente" || t.status === "andamento") && botao(t, "concluida", "Concluir")}
              {editar && (t.status === "concluida" || t.status === "dispensada") && botao(t, "pendente", "Reabrir", "mini sec")}
              <Link className="btn mini sec" href={link(t.id)}>Detalhes</Link>
            </div></td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

function PainelTarefa({ t, editar, usuarios, voltar, fechar, equipe }: {
  t: Tarefa; editar: boolean; equipe: boolean; usuarios: { id: number; nome: string }[]; voltar: string; fechar: string;
}) {
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="barra" style={{ marginBottom: 8 }}>
        <div>
          <h2 style={{ marginBottom: 2 }}>{t.sigla} · {t.cliente}</h2>
          <p className="muted" style={{ margin: 0 }}>{t.tipo} · competência {nomeCompetencia(t.competencia)} · prazo {dataBR(t.prazo)} · <Situacao t={t} />
            {t.concluida_em && ` · concluída em ${dataBR(t.concluida_em)}${equipe && t.concluida_por ? ` por ${t.concluida_por}` : ""}`}</p>
          {(t.recibo || t.arquivo) && <p className="muted" style={{ margin: "4px 0 0" }}>
            {t.arquivo && <>Arquivo gerado no Cz: {t.arquivo}</>}{t.arquivo && t.recibo && " · "}
            {t.recibo && <>Recibo {t.recibo}</>}
            {t.recibo_pdf ? <> · <a href={`/obrigacoes/recibo/${t.id}`} target="_blank" rel="noopener noreferrer">abrir recibo ↗</a></> : null}
          </p>}
        </div>
        <Link className="btn sec" href={fechar}>Fechar</Link>
      </div>
      {editar ? (
        <div className="barra" style={{ alignItems: "flex-end" }}>
          <form action={salvarTarefa} className="linha" style={{ flex: 1 }}>
            <input type="hidden" name="id" value={t.id} />
            <input type="hidden" name="voltar" value={voltar} />
            <label>Situação<select name="status" defaultValue={t.status}>
              {(Object.keys(STATUS_TAREFA) as StatusTarefa[]).map((s) => <option key={s} value={s}>{STATUS_TAREFA[s]}</option>)}
            </select></label>
            {equipe ? <label>Responsável<select name="responsavel_id" defaultValue={t.responsavel_id ?? ""}>
              <option value="">Ninguém</option>{usuarios.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select></label> : <input type="hidden" name="responsavel_id" value={t.responsavel_id ?? ""} />}
            <label>Prazo<input type="date" name="prazo" defaultValue={t.prazo} /></label>
            <label style={{ flex: 1, minWidth: 220 }}>Observação<input name="observacao" defaultValue={t.observacao ?? ""} placeholder="Ex.: aguardando extrato do cliente" /></label>
            <button type="submit">Salvar</button>
          </form>
          <form action={excluirTarefa}>
            <input type="hidden" name="id" value={t.id} /><input type="hidden" name="voltar" value={voltar} />
            <BotaoConfirmar rotulo="Excluir tarefa" titulo="Excluir tarefa" confirmar="Excluir tarefa"
              texto={<>A tarefa <strong>{t.sigla} de {t.cliente}</strong> sai do quadro deste mês, com o andamento e a observação.</>} />
          </form>
        </div>
      ) : (
        <p className="muted" style={{ margin: 0 }}>{equipe ? `Responsável: ${t.responsavel ?? "ninguém"}` : ""}{equipe && t.observacao ? " · " : ""}{t.observacao ?? ""}</p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function AbaClientes({ editar }: { editar: boolean }) {
  const db = getDb();
  const ts = tipos(db, true);
  const clientes = db.prepare(`SELECT id, nome, documento, regime FROM clientes WHERE ativo = 1 AND ${naAreaOuGeral("escritorio", "sistema_origem_id")} ORDER BY nome`)
    .all() as { id: number; nome: string; documento: string | null; regime: string | null }[];
  const tem = new Set((db.prepare(`SELECT cliente_id || ':' || tipo_id AS k FROM obrigacoes_cliente`).all() as { k: string }[]).map((r) => r.k));
  // quem ainda não tem nada marcado vem primeiro
  const linhas = clientes.map((c) => ({ ...c, marcadas: ts.filter((t) => tem.has(`${c.id}:${t.id}`)) })).sort((a, b) => Number(a.marcadas.length > 0) - Number(b.marcadas.length > 0));
  return (
    <div className="card">
      <div className="tabela"><table>
        <thead><tr><th>Cliente</th><th>Regime</th><th>Obrigações</th><th></th></tr></thead>
        <tbody>
          {linhas.length === 0 && <tr><td colSpan={4} className="muted">Nenhum cliente ativo.</td></tr>}
          {linhas.map((c) => (
            <tr key={c.id} id={`c${c.id}`}>
              <td>{c.nome}</td>
              <td>{c.regime ? REGIMES_OBRIG[c.regime] ?? c.regime : <span className="tag warn">falta</span>}</td>
              <td>{c.marcadas.length ? <span className="etiquetas">{c.marcadas.map((t) => <span key={t.id} className="etiqueta" title={t.nome}>{t.sigla}</span>)}</span> : <span className="muted">nenhuma marcada</span>}</td>
              <td className="col-acao">{editar && (
                <BotaoJanela rotulo={c.marcadas.length ? "Editar" : "Definir"} classe={c.marcadas.length ? "mini sec" : "mini"} titulo={c.nome}>
                  <form action={salvarObrigacoesCliente}>
                    <input type="hidden" name="cliente_id" value={c.id} />
                    <label className="campo">Regime<select name="regime" defaultValue={c.regime ?? ""}>
                      <option value="">—</option>{Object.entries(REGIMES_OBRIG).map(([k, r]) => <option key={k} value={k}>{r}</option>)}
                    </select></label>
                    <div className="marcas">{ts.map((t) => (
                      <label key={t.id} className="check"><input type="checkbox" name="tipo" value={t.id} defaultChecked={tem.has(`${c.id}:${t.id}`)} /> <span><b>{t.sigla}</b> <span className="muted">{t.nome}</span></span></label>
                    ))}</div>
                    <div className="acoes janela-pe">
                      <button className="sec" type="submit" name="acao" value="sugerir" title="Troca as marcações pelas obrigações comuns do regime escolhido">Marcar as do regime</button>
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

type Tipo = ReturnType<typeof tipos>[number];
const MES_CURTO = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "dia 20 do mês seguinte", "10º dia útil do 2º mês seguinte", "30/jun do ano seguinte" */
function prazoPorExtenso(t: Pick<Tipo, "periodicidade" | "dia_prazo" | "mes_prazo" | "deslocamento" | "ajuste">): string {
  const dia = lerAjuste(t.ajuste) === "dia_util" ? `${t.dia_prazo}º dia útil` : `dia ${t.dia_prazo}`;
  if (t.periodicidade === "anual") return `${dia} de ${MES_CURTO[(t.mes_prazo ?? 12) - 1]}, ano seguinte`;
  const quando = t.deslocamento === 0 ? "do próprio mês" : t.deslocamento === 1 ? "do mês seguinte" : `do ${t.deslocamento}º mês seguinte`;
  return `${dia} ${quando}${t.periodicidade === "trimestral" ? " ao trimestre" : ""}`;
}

function AbaTipos({ editar, mes }: { editar: boolean; mes: string }) {
  const ts = tipos(getDb());
  const diferentes = prazosDiferentes(ts);
  const formulario = (t: Partial<Tipo>) => (
    <form action={salvarTipo}>
      {t.id && <input type="hidden" name="id" value={t.id} />}
      <div className="linha campos">
        <label>Sigla<input name="sigla" defaultValue={t.sigla ?? ""} size={12} required /></label>
        <label style={{ flex: 1 }}>Nome<input name="nome" defaultValue={t.nome ?? ""} /></label>
      </div>
      <div className="linha campos">
        <label>Periodicidade<select name="periodicidade" defaultValue={t.periodicidade ?? "mensal"}>
          <option value="mensal">Mensal</option><option value="trimestral">Trimestral</option><option value="anual">Anual</option>
        </select></label>
        <label>Dia<input name="dia_prazo" type="number" min={1} max={31} defaultValue={t.dia_prazo ?? 20} style={{ width: 80 }} /></label>
        <label>Meses depois<input name="deslocamento" type="number" min={0} max={6} defaultValue={t.deslocamento ?? 1} style={{ width: 80 }} title="Mensal e trimestral: quantos meses depois da competência" /></label>
        <label>Mês (só anual)<input name="mes_prazo" type="number" min={1} max={12} defaultValue={t.mes_prazo ?? ""} placeholder="—" style={{ width: 80 }} /></label>
      </div>
      <label className="campo">Se cair em dia não útil<select name="ajuste" defaultValue={lerAjuste(t.ajuste)}>
        <option value="nenhum">Mantém a data</option><option value="anterior">Antecipa para o dia útil anterior</option>
        <option value="posterior">Vai para o próximo dia útil</option><option value="dia_util">O “Dia” acima conta em dias úteis (ex.: 10º)</option>
      </select></label>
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
    <>
      {editar && diferentes.length > 0 && (
        <div className="card destaque" style={{ marginBottom: 16 }}>
          <div className="barra" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>{plural(diferentes.length, "prazo")} diferente{diferentes.length > 1 ? "s" : ""} da agenda da Receita <Ajuda texto="Comparado com a Agenda Tributária 2026 da Receita Federal e, no FGTS, com a regra do FGTS Digital. Confira antes de usar. Tarefas já criadas não mudam." /></h2>
            <form action={usarPrazosOficiaisAcao}>
              <BotaoConfirmar rotulo="Usar estes prazos" classe="" perigo={false} titulo="Usar os prazos da Receita" confirmar="Usar estes prazos"
                texto={<><p style={{ marginTop: 0 }}>Muda o cadastro destas obrigações:</p><ul>{diferentes.map(({ t, regra }) => <li key={t.id}><b>{t.sigla}</b>: {regra.regra}</li>)}</ul>
                  <p className="muted" style={{ marginBottom: 0 }}>Vale para as próximas tarefas geradas. As que já existem não mudam.</p></>} />
            </form>
          </div>
          <div className="tabela"><table>
            <thead><tr><th>Obrigação</th><th>No seu cadastro</th><th>Na agenda oficial</th></tr></thead>
            <tbody>{diferentes.map(({ t, regra }) => <tr key={t.id}><td>{t.sigla}</td><td>{prazoPorExtenso(t)}{lerAjuste(t.ajuste) === "nenhum" ? ", sem olhar dia útil" : ""}</td><td>{regra.regra}</td></tr>)}</tbody>
          </table></div>
        </div>
      )}
      <div className="card">
        <div className="barra" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Obrigações e prazos</h2>
          {editar && <BotaoJanela rotulo="+ Nova obrigação" titulo="Nova obrigação" classe="sec">{formulario({})}</BotaoJanela>}
        </div>
        <div className="tabela"><table>
          <thead><tr><th>Obrigação</th><th>Prazo</th><th>Dia não útil</th><th>Regimes</th><th>Vence em {nomeMes(mes)}</th><th></th></tr></thead>
          <tbody>
            {ts.map((t) => {
              const comp = competenciaComPrazoEm(t, mes);
              return (
                <tr key={t.id} className={t.ativo ? "" : "apagada"}>
                  <td>{t.sigla}{!t.ativo && <> <span className="tag inativo">fora de uso</span></>}<div className="muted">{t.nome}</div></td>
                  <td>{prazoPorExtenso(t)}</td>
                  <td>{AJUSTES[lerAjuste(t.ajuste)]}</td>
                  <td><span className="etiquetas">{t.regimes.split(",").filter(Boolean).map((r) => <span key={r} className="etiqueta">{REGIMES_OBRIG[r.trim()] ?? r}</span>)}</span></td>
                  <td>{comp ? <>{dataBR(prazoDe(t, comp))}<div className="muted">{nomeCompetencia(comp)}</div></> : <span className="muted">—</span>}</td>
                  <td className="col-acao">{editar && <BotaoJanela rotulo="Editar" titulo={`${t.sigla} · ${t.nome}`}>{formulario(t)}</BotaoJanela>}</td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      </div>
    </>
  );
}
