import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { lerConfig } from "@/lib/config";
import { pode } from "@/lib/usuarios";
import { naArea, naAreaOuGeral } from "@/lib/financeiro";
import { brl, valorMensal } from "@/lib/util";
import { Aviso } from "@/components/ui";
import { novoCliente } from "../acoes";
import { Ficha, formatarDoc } from "./ficha";

type SP = Promise<{ id?: string; q?: string; msg?: string }>;

const doc = formatarDoc;

export default async function Clientes({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("cadastros.ver");
  const editar = pode(u, "cadastros.editar");
  const verFin = pode(u, "financeiro.ver");
  const diaPadrao = lerConfig(getDb(), "dia_vencimento_padrao");
  const sp = await searchParams;
  const db = getDb();
  const sistemas = db.prepare(`SELECT id, nome, cor FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as { id: number; nome: string; cor: string }[];
  const optsSistema = sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome.split(" (")[0]}</option>);

  if (sp.id) return <Ficha id={Number(sp.id)} u={u} msg={sp.msg} />;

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
          <thead><tr><th>Cliente</th><th>CPF/CNPJ</th><th>Origem</th><th className="num">Assinaturas</th>{verFin && <><th className="num">MRR</th><th className="num">Em atraso</th></>}</tr></thead>
          <tbody>
            {clientes.length === 0 && <tr><td colSpan={6} className="muted">Nenhum cliente. Cadastre abaixo ou sincronize o Portal em Integrações.</td></tr>}
            {clientes.map((c) => (
              <tr key={c.id} style={{ opacity: c.ativo ? 1 : 0.55 }}>
                <td><Link href={`/clientes?id=${c.id}`}>{c.nome}</Link>{c.email && <div className="muted">{c.email}</div>}</td>
                <td>{doc(c.documento)}</td>
                <td>{c.origem ? <><span className="dot" style={{ background: c.cor }} />{c.origem.split(" (")[0]}</> : <span className="muted">Manual</span>}</td>
                <td className="num">{c.ass_ativas}</td>
                {verFin && <>
                  <td className="num">{brl(mrrCliente.get(c.id) ?? 0)}</td>
                  <td className={`num ${c.atraso ? "neg" : "muted"}`}>{c.atraso ? brl(c.atraso) : "—"}</td>
                </>}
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
