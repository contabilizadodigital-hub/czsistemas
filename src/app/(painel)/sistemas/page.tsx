import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { mrrPorSistema } from "@/lib/financeiro";
import { brl, mesAtual, plural } from "@/lib/util";
import { Aviso, Kpi, Tag } from "@/components/ui";
import { linkAbrir, ssoAtivo } from "@/lib/sso";
import { novoSistema, salvarSistema } from "../acoes";

const STATUS = [["producao", "Produção"], ["homologacao", "Homologação"], ["desenvolvimento", "Desenvolvimento"], ["pausado", "Pausado"]];

export default async function Sistemas({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  await exigirLogin("sistemas");
  const { msg } = await searchParams;
  const db = getDb();
  const comp = mesAtual();
  const sistemas = mrrPorSistema(db);
  const custos = new Map(
    (db.prepare(`SELECT sistema_id, SUM(valor_centavos) v FROM despesas WHERE competencia = ? AND status != 'cancelada' GROUP BY 1`)
      .all(comp) as { sistema_id: number; v: number }[]).map((r) => [r.sistema_id, r.v])
  );
  const fat = new Map(
    (db.prepare(`SELECT sistema_id, SUM(valor_centavos) v FROM faturas WHERE competencia = ? AND status != 'cancelada' GROUP BY 1`)
      .all(comp) as { sistema_id: number; v: number }[]).map((r) => [r.sistema_id, r.v])
  );
  return (
    <>
      <p style={{ margin: "0 0 6px" }}><Link href="/configuracoes">← Configurações</Link></p>
      <h1>Sistemas</h1>
      <p className="sub">Cada sistema do escritório com status, receita, custo e margem no mês atual. Defina o endereço de cada um para abrir direto pelo menu.</p>
      <Aviso msg={msg} />
      {!ssoAtivo() && <div className="aviso">Login unificado desligado: defina <code>SSO_SECRET</code> na configuração da Central e o mesmo valor no outro sistema.</div>}
      {sistemas.map((s) => {
        const receita = fat.get(s.id) ?? 0, custo = custos.get(s.id) ?? 0;
        return (
          <div className="card" key={s.id} style={{ marginBottom: 16, borderLeft: `4px solid ${s.cor}` }}>
            <div className="barra"><h2 style={{ margin: 0 }}>{s.nome}</h2>
              <div className="acoes"><Tag s={s.status} />
                {s.app_url && <a className="btn sec" href={linkAbrir(s)!} target="_blank" rel="noopener noreferrer">Abrir ↗</a>}</div></div>
            {s.descricao && <p className="muted" style={{ marginTop: 0 }}>{s.descricao}</p>}
            <div className="grid kpis" style={{ marginBottom: 12 }}>
              <Kpi rot="Receita recorrente" val={brl(s.mrr)} det={`${plural(s.assinaturas, "assinatura ativa")}`} />
              <Kpi rot="Faturado no mês" val={brl(receita)} />
              <Kpi rot="Custo direto no mês" val={brl(custo)} />
              <Kpi rot="Margem direta" val={brl(receita - custo)} tom={receita - custo >= 0 ? "pos" : "neg"}
                   det={receita ? `${Math.round(((receita - custo) / receita) * 100)}%` : undefined} />
            </div>
            <details>
              <summary>Editar</summary>
              <form action={salvarSistema} className="linha">
                <input type="hidden" name="id" value={s.id} />
                <label>Nome<input name="nome" defaultValue={s.nome} required /></label>
                <label>Status<select name="status" defaultValue={s.status}>{STATUS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select></label>
                <label>Cor<input type="color" name="cor" defaultValue={s.cor} /></label>
                <label style={{ flex: 1, minWidth: 220 }}>Descrição<input name="descricao" defaultValue={s.descricao ?? ""} /></label>
                <label style={{ flex: 1, minWidth: 220 }}>Endereço para abrir o sistema<input name="app_url" type="url" defaultValue={s.app_url ?? ""} placeholder="https://…" /></label>
                <input type="hidden" name="sso" value="0" />
                <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <input type="checkbox" name="sso" value="1" defaultChecked={Boolean(s.sso)} /> Login unificado (entra pela Central)
                </label>
                <button type="submit">Salvar</button>
              </form>
            </details>
          </div>
        );
      })}
      <div className="card">
        <h2>Novo sistema</h2>
        <form action={novoSistema} className="linha">
          <label>Nome<input name="nome" required /></label>
          <label>Status<select name="status" defaultValue="desenvolvimento">{STATUS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select></label>
          <label>Cor<input type="color" name="cor" defaultValue="#64748b" /></label>
          <button type="submit">Criar</button>
        </form>
      </div>
    </>
  );
}
