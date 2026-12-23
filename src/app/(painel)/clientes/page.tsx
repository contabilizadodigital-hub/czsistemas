import Link from "next/link";
import { BotaoJanela } from "@/components/acoes";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { lerConfig, todasConfig } from "@/lib/config";
import { pode } from "@/lib/usuarios";
import { naArea, naAreaOuGeral } from "@/lib/financeiro";
import { brl, valorMensal, plural } from "@/lib/util";
import { FALTAS, faltasDoCliente, type ClienteCadastro, type Falta } from "@/lib/cadastro";
import { REGIMES_OBRIG } from "@/lib/obrigacoes";
import { atividadeDoWhatsApp, avaliarRisco } from "@/lib/risco";
import { situacaoCliente } from "@/lib/clientes-tela";
import { hoje } from "@/lib/util";
import { Ajuda, Aviso } from "@/components/ui";
import { CampoDocumento, CampoTelefone, CamposEndereco, MarcarTodos } from "@/components/cadastro";
import { clientesEmLote, novoCliente } from "../acoes";
import { Ficha, formatarDoc } from "./ficha";

type SP = Promise<{ id?: string; q?: string; msg?: string; falta?: string; novo?: string; ver?: string }>;

const doc = formatarDoc;

export default async function Clientes({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("cadastros.ver");
  const editar = pode(u, "cadastros.editar");
  const verFin = pode(u, "financeiro.ver");
  const sp = await searchParams;
  const db = getDb();
  const cfg = todasConfig(db);
  const diaPadrao = lerConfig(db, "dia_vencimento_padrao");
  const sistemas = db.prepare(`SELECT id, nome, cor FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as { id: number; nome: string; cor: string }[];
  const optsSistema = sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome.split(" (")[0]}</option>);
  const optsRegime = Object.entries(REGIMES_OBRIG).map(([k, r]) => <option key={k} value={k}>{r}</option>);

  if (sp.id) return <Ficha id={Number(sp.id)} u={u} msg={sp.msg} />;

  const q = (sp.q ?? "").trim();
  const falta = (sp.falta && sp.falta in FALTAS ? sp.falta : "") as Falta | "";
  const emRisco = new Set(avaliarRisco(db, hoje(), atividadeDoWhatsApp(db)).filter((r) => r.nivel !== "baixo" && !r.tudoCertoAte).map((r) => r.id));
  const base = (db.prepare(`
    SELECT c.id, c.nome, c.documento, c.email, c.telefone, c.ativo, c.regime, c.horas_mes, c.cep, c.logradouro, c.numero, c.bairro, c.municipio_ibge,
      s.nome AS origem, s.cor,
      (SELECT COUNT(*) FROM obrigacoes_cliente o WHERE o.cliente_id = c.id) AS obrigacoes,
      (SELECT COUNT(*) FROM assinaturas a WHERE a.cliente_id = c.id AND a.status = 'ativa') AS ass_ativas,
      (SELECT COALESCE(SUM(valor_centavos),0) FROM faturas f WHERE f.cliente_id = c.id AND f.status='pendente' AND f.vencimento < '${hoje()}' AND ${naArea("escritorio", "f.sistema_id")}) AS atraso,
      (SELECT f.id FROM faturas f WHERE f.cliente_id = c.id AND f.status='pendente' AND f.vencimento < '${hoje()}' AND ${naArea("escritorio", "f.sistema_id")} ORDER BY f.vencimento LIMIT 1) AS fatura_atrasada
    FROM clientes c LEFT JOIN sistemas s ON s.id = c.sistema_origem_id
    WHERE ${naAreaOuGeral("escritorio", "c.sistema_origem_id")} AND (? = '' OR c.nome LIKE ? OR c.documento LIKE ? OR c.email LIKE ?)
    ORDER BY c.ativo DESC, c.nome LIMIT 500`).all(q, `%${q}%`, `%${q.replace(/\D/g, "") || q}%`, `%${q}%`) as Record<string, any>[])
    .map((c): Record<string, any> & { faltas: Falta[]; sit: ReturnType<typeof situacaoCliente> } => {
      const faltas = c.ativo ? faltasDoCliente(c as unknown as ClienteCadastro, cfg.horas_padrao_regime) : [] as Falta[];
      return { ...c, faltas, sit: situacaoCliente({ id: c.id, ativo: c.ativo, atraso: c.atraso, fatura_atrasada: c.fatura_atrasada, faltas, emRisco: emRisco.has(c.id) }) };
    });
  const ABAS = {
    atencao: (c: (typeof base)[number]) => c.sit.atencao,
    atraso: (c: (typeof base)[number]) => c.sit.rot === "Em atraso",
    incompleto: (c: (typeof base)[number]) => c.faltas.length > 0,
    risco: (c: (typeof base)[number]) => Boolean(c.ativo) && emRisco.has(c.id),
    todos: (c: (typeof base)[number]) => Boolean(c.ativo),
    inativos: (c: (typeof base)[number]) => !c.ativo,
  };
  type Aba = keyof typeof ABAS;
  const conta = Object.fromEntries(Object.entries(ABAS).map(([k, f]) => [k, base.filter(f).length])) as Record<Aba, number>;
  const ver: Aba = falta ? "incompleto" : sp.ver && sp.ver in ABAS ? (sp.ver as Aba) : !q && conta.atencao > 0 ? "atencao" : "todos";
  const clientes = base.filter((c) => ABAS[ver](c) && (!falta || c.faltas.includes(falta)));
  const assAtivas = db.prepare(`SELECT cliente_id, ciclo, valor_centavos FROM assinaturas WHERE status='ativa' AND ${naArea("escritorio")}`).all() as { cliente_id: number; ciclo: string; valor_centavos: number }[];
  const mrrCliente = new Map<number, number>();
  for (const a of assAtivas) mrrCliente.set(a.cliente_id, (mrrCliente.get(a.cliente_id) ?? 0) + valorMensal(a));
  const voltar = `/clientes?${new URLSearchParams({ ...(falta ? { falta } : { ver }), ...(q ? { q } : {}) }).toString()}`;
  const comQ = q ? `&q=${encodeURIComponent(q)}` : "";
  const cols = 5 + (verFin ? 2 : 0) + (editar ? 1 : 0);

  const formNovo = (
        <form action={novoCliente} className="grid" style={{ gap: 14 }}>
          <div className="linha">
            <label style={{ flex: 2, minWidth: 220 }}>Nome / razão social<input name="nome" required /></label>
            <CampoDocumento />
            <label>E-mail<input type="email" name="email" size={24} /></label>
            <CampoTelefone />
          </div>
          <div className="linha">
            <label>Regime<select name="regime" defaultValue=""><option value="">—</option>{optsRegime}</select></label>
            <label style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-end" }}><input type="checkbox" name="aplicar_obrigacoes" value="1" defaultChecked /> Marcar as obrigações do regime</label>
            <label>Horas/mês<input name="horas_mes" inputMode="decimal" size={5} placeholder="estimativa" /></label>
          </div>
          <div className="linha"><CamposEndereco /></div>
          <div className="linha">
            <label>Sistema<select name="sistema_id">{optsSistema}</select></label>
            <label>Plano (opcional)<input name="plano" /></label>
            <label>Valor (R$)<input name="valor" inputMode="decimal" size={9} /></label>
            <label>Ciclo<select name="ciclo"><option>mensal</option><option>trimestral</option><option>anual</option></select></label>
            <label>Dia venc.<input type="number" name="dia_vencimento" min={1} max={31} defaultValue={diaPadrao} style={{ width: 70 }} /></label>
            <button type="submit" style={{ alignSelf: "flex-end" }}>Cadastrar</button>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>O endereço completo, o CPF/CNPJ e o e-mail são usados na nota fiscal. O CEP preenche o endereço sozinho; confira antes de salvar.</p>
        </form>
  );

  return (
    <>
      <div className="barra">
        <div><h1>Clientes</h1><p className="sub" style={{ margin: 0 }}>{plural(conta.todos, "cliente ativo")} de todos os sistemas.</p></div>
        <div className="acoes">
          <form className="linha" action="/clientes">{falta && <input type="hidden" name="falta" value={falta} />}<input name="q" placeholder="Nome, CPF/CNPJ ou e-mail" defaultValue={q} /><button className="sec">Buscar</button></form>
          {editar && <BotaoJanela rotulo="+ Novo cliente" titulo="Novo cliente" classe="" largura={860}>{formNovo}</BotaoJanela>}
        </div>
      </div>
      <Aviso msg={sp.msg} />

      <div className="abas">
        {([["atencao", "Precisa de atenção"], ["atraso", "Em atraso"], ["incompleto", "Cadastro incompleto"], ["risco", "Em risco"], ["todos", "Todos"], ["inativos", "Inativos"]] as [Aba, string][])
          .map(([k, rot]) => <Link key={k} className={ver === k && !falta ? "ativa" : ""} href={`/clientes?ver=${k}${comQ}`}>{rot} ({conta[k]})</Link>)}
      </div>
      {ver === "incompleto" && (
        <div className="abas" style={{ marginTop: -6 }}>
          <span className="muted" style={{ alignSelf: "center" }}>Falta:</span>
          {(Object.keys(FALTAS) as Falta[]).map((k) => (
            <Link key={k} className={falta === k ? "ativa" : ""} href={`/clientes?falta=${k}${comQ}`}>{FALTAS[k].curto}</Link>
          ))}
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <form id="lote" action={clientesEmLote}>
          <input type="hidden" name="voltar" value={voltar} />
          {editar && clientes.length > 0 && (
            <div className="linha" style={{ marginBottom: 10, alignItems: "flex-end", gap: 10 }}>
              <MarcarTodos form="lote" />
              <span className="lote-acoes">
              <span className="muted" style={{ alignSelf: "center" }}>Com os marcados:</span>
              <label>Regime<select name="regime" defaultValue=""><option value="">—</option>{optsRegime}</select></label>
              <button type="submit" name="acao" value="regime" className="sec">Definir regime</button>
              <button type="submit" name="acao" value="obrigacoes" className="sec" title="Acrescenta as obrigações sugeridas para o regime de cada cliente, sem repetir as que ele já tem">Aplicar obrigações do regime</button>
              <label>Horas/mês<input name="horas_mes" inputMode="decimal" size={5} placeholder="h" /></label>
              <button type="submit" name="acao" value="horas" className="sec">Definir horas</button>
              </span>
            </div>
          )}
          <div className="tabela"><table>
            <thead><tr>{editar && <th style={{ width: 28 }}></th>}<th>Cliente</th><th className="so-pc">CPF/CNPJ</th><th className="so-pc">Regime</th>{verFin && <><th className="num so-pc">Receita mensal</th><th className="num so-pc">Em atraso</th></>}<th>Situação <Ajuda texto="Em atraso: tem fatura vencida. Em risco: sinais de que pode sair (veja Clientes em risco). Cadastro incompleto: falta regime, WhatsApp, obrigações, horas ou dados para nota." /></th><th className="so-pc">Próximo passo</th></tr></thead>
            <tbody>
              {clientes.length === 0 && <tr><td colSpan={cols} className="muted">{ver !== "todos" ? "Nenhum cliente aqui. 🎉" : "Nenhum cliente. Clique em “+ Novo cliente” ou sincronize o Portal em Integrações."}</td></tr>}
              {clientes.map((c) => (
                <tr key={c.id} style={{ opacity: c.ativo ? 1 : 0.55 }}>
                  {editar && <td><input type="checkbox" name="ids" value={c.id} aria-label={`Selecionar ${c.nome}`} /></td>}
                  <td><Link href={`/clientes?id=${c.id}`}>{c.nome}</Link><div className="muted so-pc uma-linha">{c.origem ? <><span className="dot" style={{ background: c.cor }} />{c.origem.split(" (")[0]}</> : "Manual"}{c.email && <> · {c.email}</>}</div></td>
                  <td className="so-pc nq">{doc(c.documento)}</td>
                  <td className="so-pc">{c.regime ? REGIMES_OBRIG[c.regime] ?? c.regime : <span className="muted">—</span>}<div className="muted" style={{ whiteSpace: "nowrap" }}>{plural(c.ass_ativas, "assinatura")}</div></td>
                  {verFin && <>
                    <td className="num so-pc">{brl(mrrCliente.get(c.id) ?? 0)}</td>
                    <td className={`num so-pc ${c.atraso ? "neg" : "muted"}`}>{c.atraso ? brl(c.atraso) : "—"}</td>
                  </>}
                  <td style={{ whiteSpace: "nowrap" }}><span className={`tag ${c.sit.tom}`} title={c.faltas.length ? c.faltas.map((x) => FALTAS[x].rotulo).join("; ") : undefined}>{c.sit.rot}</span>{c.sit.href && <div className="so-cel"><Link href={c.sit.href}>{c.sit.passo}</Link></div>}</td>
                  <td className="so-pc" style={{ whiteSpace: "nowrap" }}>{c.sit.href ? <Link href={c.sit.href}>{c.sit.passo}</Link> : <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </form>
      </div>

    </>
  );
}
