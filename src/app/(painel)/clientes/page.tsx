import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { lerConfig } from "@/lib/config";
import { pode } from "@/lib/usuarios";
import { naArea, naAreaOuGeral } from "@/lib/financeiro";
import { brl, dataBR, hoje, valorMensal } from "@/lib/util";
import { AcaoStatus, Aviso, Tag, statusFatura } from "@/components/ui";
import { novaAssinatura, novoCliente, statusAssinatura } from "../acoes";

type SP = Promise<{ id?: string; q?: string; msg?: string }>;

function doc(d: string | null) {
  if (!d) return "—";
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return d;
}

export default async function Clientes({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("cadastros.ver");
  const editar = pode(u, "cadastros.editar");
  const diaPadrao = lerConfig(getDb(), "dia_vencimento_padrao");
  const sp = await searchParams;
  const db = getDb();
  const sistemas = db.prepare(`SELECT id, nome, cor FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as { id: number; nome: string; cor: string }[];
  const optsSistema = sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome.split(" (")[0]}</option>);

  if (sp.id) {
    const c = db.prepare(`SELECT c.*, s.nome AS origem FROM clientes c LEFT JOIN sistemas s ON s.id = c.sistema_origem_id WHERE c.id = ? AND ${naAreaOuGeral("escritorio", "c.sistema_origem_id")}`)
      .get(Number(sp.id)) as Record<string, any> | undefined;
    if (!c) return <p>Cliente não encontrado. <Link href="/clientes">Voltar</Link></p>;
    const ass = db.prepare(`SELECT a.*, s.nome AS sistema, s.cor FROM assinaturas a JOIN sistemas s ON s.id = a.sistema_id WHERE cliente_id = ? AND s.area = 'escritorio' ORDER BY a.status, a.inicio`)
      .all(c.id) as Record<string, any>[];
    const fat = db.prepare(`SELECT f.*, s.nome AS sistema FROM faturas f JOIN sistemas s ON s.id = f.sistema_id WHERE cliente_id = ? AND s.area = 'escritorio' ORDER BY vencimento DESC LIMIT 36`)
      .all(c.id) as Record<string, any>[];
    const d = hoje();
    return (
      <>
        <p><Link href="/clientes">← Clientes</Link></p>
        <h1>{c.nome}</h1>
        <p className="sub">{doc(c.documento)} · {c.email ?? "sem e-mail"}{c.telefone ? ` · ${c.telefone}` : ""} · origem: {c.origem ?? "manual"}{c.externo_id ? ` (#${c.externo_id})` : ""}</p>
        <Aviso msg={sp.msg} />
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Assinaturas</h2>
          <div className="tabela"><table>
            <thead><tr><th>Sistema</th><th>Plano</th><th>Ciclo</th><th>Dia</th><th>Início</th><th>Status</th><th className="num">Valor</th><th></th></tr></thead>
            <tbody>
              {ass.length === 0 && <tr><td colSpan={8} className="muted">Sem assinaturas.</td></tr>}
              {ass.map((a) => (
                <tr key={a.id}>
                  <td><span className="dot" style={{ background: a.cor }} />{a.sistema.split(" (")[0]}</td>
                  <td>{a.plano}</td><td>{a.ciclo}</td><td>{a.dia_vencimento}</td>
                  <td>{dataBR(a.inicio)}{a.fim ? ` → ${dataBR(a.fim)}` : ""}</td>
                  <td><Tag s={a.status} /></td>
                  <td className="num">{brl(a.valor_centavos)}</td>
                  <td>
{editar && (<>
                    <div className="acoes">
                      {a.status === "ativa" && <>
                        <AcaoStatus action={statusAssinatura} id={a.id} status="suspensa" rotulo="Suspender" classe="mini sec" extra={{ cliente_id: c.id }} />
                        <AcaoStatus action={statusAssinatura} id={a.id} status="cancelada" rotulo="Cancelar" classe="mini perigo" extra={{ cliente_id: c.id }} /></>}
                      {a.status !== "ativa" && <AcaoStatus action={statusAssinatura} id={a.id} status="ativa" rotulo="Reativar" classe="mini sec" extra={{ cliente_id: c.id }} />}
                    </div>

</>)}                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
{editar && (<>
          <details style={{ marginTop: 14 }}>
            <summary>Adicionar assinatura</summary>
            <form action={novaAssinatura} className="linha">
              <input type="hidden" name="cliente_id" value={c.id} />
              <label>Sistema<select name="sistema_id">{optsSistema}</select></label>
              <label>Plano<input name="plano" required /></label>
              <label>Valor (R$)<input name="valor" inputMode="decimal" required size={9} /></label>
              <label>Ciclo<select name="ciclo"><option>mensal</option><option>trimestral</option><option>anual</option></select></label>
              <label>Dia venc.<input type="number" name="dia_vencimento" min={1} max={31} defaultValue={diaPadrao} style={{ width: 70 }} /></label>
              <label>Início<input type="date" name="inicio" defaultValue={hoje()} /></label>
              <button type="submit">Adicionar</button>
            </form>
          </details>
</>)}
        </div>
        <div className="card">
          <h2>Faturas</h2>
          <div className="tabela"><table>
            <thead><tr><th>Competência</th><th>Descrição</th><th>Vencimento</th><th>Status</th><th className="num">Valor</th></tr></thead>
            <tbody>
              {fat.length === 0 && <tr><td colSpan={5} className="muted">Sem faturas.</td></tr>}
              {fat.map((f) => (
                <tr key={f.id}>
                  <td><Link href={`/faturamento?competencia=${f.competencia}`}>{f.competencia}</Link></td>
                  <td>{f.descricao}</td><td>{dataBR(f.vencimento)}</td>
                  <td><Tag s={statusFatura(f.status, f.vencimento, d)} /></td>
                  <td className="num">{brl(f.valor_centavos)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      </>
    );
  }

  const q = (sp.q ?? "").trim();
  const clientes = db.prepare(`
    SELECT c.id, c.nome, c.documento, c.email, c.ativo, s.nome AS origem, s.cor,
      (SELECT COUNT(*) FROM assinaturas a WHERE a.cliente_id = c.id AND a.status = 'ativa') AS ass_ativas,
      (SELECT COALESCE(SUM(valor_centavos),0) FROM faturas f WHERE f.cliente_id = c.id AND f.status='pendente' AND f.vencimento < date('now')) AS atraso
    FROM clientes c LEFT JOIN sistemas s ON s.id = c.sistema_origem_id
    WHERE ${naAreaOuGeral("escritorio", "c.sistema_origem_id")} AND (? = '' OR c.nome LIKE ? OR c.documento LIKE ? OR c.email LIKE ?)
    ORDER BY c.ativo DESC, c.nome LIMIT 300`).all(q, `%${q}%`, `%${q.replace(/\D/g, "") || q}%`, `%${q}%`) as Record<string, any>[];
  const assAtivas = db.prepare(`SELECT cliente_id, ciclo, valor_centavos FROM assinaturas WHERE status='ativa' AND ${naArea("escritorio")}`).all() as { cliente_id: number; ciclo: string; valor_centavos: number }[];
  const mrrCliente = new Map<number, number>();
  for (const a of assAtivas) mrrCliente.set(a.cliente_id, (mrrCliente.get(a.cliente_id) ?? 0) + valorMensal(a));

  return (
    <>
      <div className="barra">
        <div><h1>Clientes e assinaturas</h1><p className="sub" style={{ margin: 0 }}>Base unificada dos clientes de todos os sistemas.</p></div>
        <form className="linha" action="/clientes"><input name="q" placeholder="Nome, CPF/CNPJ ou e-mail" defaultValue={q} /><button className="sec">Buscar</button></form>
      </div>
      <Aviso msg={sp.msg} />
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="tabela"><table>
          <thead><tr><th>Cliente</th><th>CPF/CNPJ</th><th>Origem</th><th className="num">Assinaturas</th><th className="num">MRR</th><th className="num">Em atraso</th></tr></thead>
          <tbody>
            {clientes.length === 0 && <tr><td colSpan={6} className="muted">Nenhum cliente. Cadastre abaixo ou sincronize o Portal em Integrações.</td></tr>}
            {clientes.map((c) => (
              <tr key={c.id} style={{ opacity: c.ativo ? 1 : 0.55 }}>
                <td><Link href={`/clientes?id=${c.id}`}>{c.nome}</Link>{c.email && <div className="muted">{c.email}</div>}</td>
                <td>{doc(c.documento)}</td>
                <td>{c.origem ? <><span className="dot" style={{ background: c.cor }} />{c.origem.split(" (")[0]}</> : <span className="muted">Manual</span>}</td>
                <td className="num">{c.ass_ativas}</td>
                <td className="num">{brl(mrrCliente.get(c.id) ?? 0)}</td>
                <td className={`num ${c.atraso ? "neg" : "muted"}`}>{c.atraso ? brl(c.atraso) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>
{editar && (<>
      <div className="card">
        <h2>Novo cliente</h2>
        <form action={novoCliente} className="linha">
          <label>Nome<input name="nome" required /></label>
          <label>CPF/CNPJ<input name="documento" /></label>
          <label>E-mail<input type="email" name="email" /></label>
          <label>Telefone<input name="telefone" /></label>
          <label>Sistema<select name="sistema_id">{optsSistema}</select></label>
          <label>Plano (opcional)<input name="plano" /></label>
          <label>Valor (R$)<input name="valor" inputMode="decimal" size={9} /></label>
          <label>Ciclo<select name="ciclo"><option>mensal</option><option>trimestral</option><option>anual</option></select></label>
          <label>Dia venc.<input type="number" name="dia_vencimento" min={1} max={31} defaultValue={diaPadrao} style={{ width: 70 }} /></label>
          <button type="submit">Cadastrar</button>
        </form>
      </div>
</>)}
    </>
  );
}
