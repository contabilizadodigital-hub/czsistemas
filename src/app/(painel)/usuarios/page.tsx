import Link from "next/link";
import { BotaoConfirmar, BotaoJanela } from "@/components/acoes";
import { cookies } from "next/headers";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { PAPEIS, rotuloEvento, sistemasLiberados, type Papel, type Usuario } from "@/lib/usuarios";
import { Aviso } from "@/components/ui";
import { gerarNovaSenha, novoUsuario, salvarUsuario } from "../acoes-usuarios";

type SP = Promise<{ id?: string; msg?: string }>;

function quando(iso: string | null) {
  return iso ? new Date(iso + "Z").toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "nunca";
}

function CamposAcesso({ sistemas, papel, liberados }: {
  sistemas: { slug: string; nome: string }[]; papel?: Papel; liberados: string[] | null;
}) {
  return (
    <>
      <label>Papel
        <select name="papel" defaultValue={papel ?? "atendimento"}>
          {(Object.keys(PAPEIS) as Papel[]).map((p) => <option key={p} value={p}>{PAPEIS[p].nome}</option>)}
        </select>
      </label>
      <fieldset style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "6px 10px", display: "flex", gap: 12, flexWrap: "wrap" }}>
        <legend className="muted" style={{ fontSize: 13 }}>Sistemas que pode abrir</legend>
        <label className="check"><input type="checkbox" name="todos_sistemas" value="1" defaultChecked={liberados === null} /> Todos</label>
        {sistemas.map((s) => (
          <label key={s.slug} className="check">
            <input type="checkbox" name="sistemas" value={s.slug} defaultChecked={liberados?.includes(s.slug) ?? false} />
            {s.nome.split(" (")[0]}
          </label>
        ))}
      </fieldset>
    </>
  );
}

export default async function Usuarios({ searchParams }: { searchParams: SP }) {
  const eu = await exigirLogin("usuarios");
  const sp = await searchParams;
  const db = getDb();
  const sistemas = db.prepare(`SELECT slug, nome FROM sistemas ORDER BY id`).all() as { slug: string; nome: string }[];
  const nomeSistema = (slug: string) => sistemas.find((s) => s.slug === slug)?.nome.split(" (")[0] ?? slug;

  if (sp.id) {
    const u = db.prepare(`SELECT * FROM usuarios WHERE id = ?`).get(Number(sp.id)) as Usuario | undefined;
    if (!u) return <p>Usuário não encontrado. <Link href="/usuarios">Voltar</Link></p>;
    let senhaTemp: string | null = null;
    try {
      const c = JSON.parse((await cookies()).get("central_senha_temp")?.value ?? "null");
      if (c?.id === u.id) senhaTemp = String(c.senha);
    } catch {}
    const eventos = db.prepare(`SELECT evento, detalhe, ip, criado_em FROM auditoria WHERE usuario_id = ? OR email = ? ORDER BY id DESC LIMIT 30`)
      .all(u.id, u.email) as Record<string, string>[];
    return (
      <>
        <p><Link href="/usuarios">← Usuários</Link></p>
        <h1>{u.nome}</h1>
        <p className="sub">{u.email} · último acesso: {quando(u.ultimo_acesso)}</p>
        {senhaTemp && (
          <div className="aviso">
            Senha temporária: <code style={{ fontSize: 15 }}>{senhaTemp}</code> — envie para a pessoa. No primeiro acesso ela será obrigada a trocar.
            Ela some desta tela em 1 minuto.
          </div>
        )}
        <Aviso msg={sp.msg} />
        <div className="grid duas">
          <div className="card">
            <h2>Acesso</h2>
            <form action={salvarUsuario} className="linha" style={{ flexDirection: "column", alignItems: "stretch" }}>
              <input type="hidden" name="id" value={u.id} />
              <label>Nome<input name="nome" defaultValue={u.nome} required /></label>
              <CamposAcesso sistemas={sistemas} papel={u.papel} liberados={sistemasLiberados({ papel: "leitura", sistemas: u.sistemas })} />
              <label className="check"><input type="checkbox" name="ativo" value="1" defaultChecked={Boolean(u.ativo)} /> Ativo (desmarque para bloquear o acesso)</label>
              <p className="muted" style={{ margin: 0 }}>{PAPEIS[u.papel].descricao} Administradores abrem todos os sistemas.</p>
              <button type="submit">Salvar</button>
            </form>
          </div>
          <div className="card">
            <h2>Senha</h2>
            <p className="muted" style={{ marginTop: 0 }}>Gera uma senha temporária, encerra as sessões da pessoa (inclusive no ZapFlow) e exige troca no próximo acesso.</p>
            <form action={gerarNovaSenha}>
              <input type="hidden" name="id" value={u.id} />
              <BotaoConfirmar rotulo="Gerar nova senha" classe="perigo" titulo="Gerar nova senha" confirmar="Gerar nova senha"
                texto={<>A senha atual de <strong>{u.nome}</strong> deixa de valer e todas as sessões dela são encerradas, inclusive no ZapFlow.</>} />
            </form>
            {u.id === eu.id && <p className="muted">Este é você: para trocar sua própria senha use <Link href="/conta">Minha conta</Link>.</p>}
          </div>
        </div>
        <div className="card" style={{ marginTop: 16 }}>
          <h2>Atividade</h2>
          <div className="tabela"><table>
            <thead><tr><th>Quando</th><th>Evento</th><th>Detalhe</th><th>IP</th></tr></thead>
            <tbody>
              {eventos.length === 0 && <tr><td colSpan={4} className="muted">Sem atividade.</td></tr>}
              {eventos.map((a, i) => (
                <tr key={i}><td>{quando(a.criado_em)}</td><td>{rotuloEvento(a.evento)}</td><td>{a.detalhe ?? ""}</td><td className="muted">{a.ip ?? ""}</td></tr>
              ))}
            </tbody>
          </table></div>
        </div>
      </>
    );
  }

  const usuarios = db.prepare(`SELECT * FROM usuarios ORDER BY ativo DESC, nome`).all() as Usuario[];
  const auditoria = db.prepare(`SELECT a.*, u.nome FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id ORDER BY a.id DESC LIMIT 40`)
    .all() as Record<string, string>[];
  return (
    <>
      <div className="barra">
        <div><h1>Usuários e acessos</h1><p className="sub" style={{ margin: 0 }}>Quem entra na Central, o que pode fazer e quais sistemas abre.</p></div>
        <BotaoJanela rotulo="+ Novo usuário" titulo="Novo usuário" classe=""><form action={novoUsuario} className="linha" style={{ flexDirection: "column", alignItems: "stretch" }}>
            <label>Nome<input name="nome" required /></label>
            <label>E-mail<input type="email" name="email" required /></label>
            <CamposAcesso sistemas={sistemas} liberados={[]} />
            <div className="acoes janela-pe"><button type="submit">Criar e gerar senha temporária</button></div>
          </form></BotaoJanela>
      </div>
      <Aviso msg={sp.msg} />
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="tabela"><table>
          <thead><tr><th>Nome</th><th>Papel</th><th>Sistemas</th><th>Último acesso</th><th>Situação</th></tr></thead>
          <tbody>{usuarios.map((u) => {
            const lib = sistemasLiberados(u);
            return (
              <tr key={u.id} style={{ opacity: u.ativo ? 1 : 0.55 }}>
                <td><Link href={`/usuarios?id=${u.id}`}>{u.nome}</Link><div className="muted">{u.email}</div></td>
                <td>{PAPEIS[u.papel].nome}</td>
                <td>{lib === null ? "Todos" : lib.length ? lib.map(nomeSistema).join(", ") : <span className="muted">Nenhum</span>}</td>
                <td>{quando(u.ultimo_acesso)}</td>
                <td>{u.ativo ? <span className="tag ok">Ativo</span> : <span className="tag">Bloqueado</span>}
                  {u.trocar_senha ? <span className="tag warn" style={{ marginLeft: 4 }}>Senha temporária</span> : null}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </div>

      <details className="card" style={{ marginBottom: 16 }}><summary>O que cada papel pode fazer</summary>
          <div className="tabela"><table><tbody>
            {(Object.keys(PAPEIS) as Papel[]).map((p) => (
              <tr key={p}><td style={{ whiteSpace: "nowrap" }}><strong>{PAPEIS[p].nome}</strong></td><td className="muted">{PAPEIS[p].descricao}</td></tr>
            ))}
          </tbody></table></div>
      </details>

      <div className="card">
        <h2>Registro de acessos</h2>
        <div className="tabela"><table>
          <thead><tr><th>Quando</th><th>Quem</th><th>Evento</th><th>Detalhe</th><th>IP</th></tr></thead>
          <tbody>{auditoria.map((a) => (
            <tr key={a.id}><td>{quando(a.criado_em)}</td><td>{a.nome ?? a.email ?? "—"}</td><td>{rotuloEvento(a.evento)}</td><td>{a.detalhe ?? ""}</td><td className="muted">{a.ip ?? ""}</td></tr>
          ))}</tbody>
        </table></div>
      </div>
    </>
  );
}
