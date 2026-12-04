import { exigirLogin } from "@/lib/auth";
import { BotaoConfirmar } from "@/components/acoes";
import { getDb } from "@/lib/db";
import { PAPEIS, rotuloEvento, sistemasLiberados } from "@/lib/usuarios";
import { Aviso } from "@/components/ui";
import { encerrarOutrasSessoes, trocarMinhaSenha } from "../acoes-usuarios";

export default async function Conta({ searchParams }: { searchParams: Promise<{ msg?: string; trocar?: string }> }) {
  const u = await exigirLogin();
  const { msg, trocar } = await searchParams;
  const db = getDb();
  const lib = sistemasLiberados(u);
  const nomes = (db.prepare(`SELECT slug, nome FROM sistemas`).all() as { slug: string; nome: string }[]);
  const acessos = db.prepare(`SELECT evento, detalhe, ip, criado_em FROM auditoria WHERE usuario_id = ? OR email = ? ORDER BY id DESC LIMIT 15`)
    .all(u.id, u.email) as Record<string, string>[];
  return (
    <>
      <h1>Minha conta</h1>
      <p className="sub">{u.nome} · {u.email} · {PAPEIS[u.papel].nome}</p>
      {(trocar || u.trocar_senha) && !msg && <div className="aviso">Defina uma senha sua antes de continuar (a atual é temporária).</div>}
      <Aviso msg={msg} />
      <div className="grid duas">
        <div className="card">
          <h2>Trocar senha</h2>
          <form action={trocarMinhaSenha} className="linha" style={{ flexDirection: "column", alignItems: "stretch" }}>
            <label>Senha atual<input type="password" name="atual" required autoComplete="current-password" /></label>
            <label>Nova senha (mín. 8, letras e números)<input type="password" name="nova" required minLength={8} autoComplete="new-password" /></label>
            <label>Repita a nova senha<input type="password" name="nova2" required minLength={8} autoComplete="new-password" /></label>
            <button type="submit">Salvar nova senha</button>
          </form>
        </div>
        <div className="card">
          <h2>Acessos</h2>
          <p className="muted" style={{ marginTop: 0 }}>{PAPEIS[u.papel].descricao}</p>
          <p>Sistemas que você abre: <strong>{lib === null ? "todos" : lib.length ? lib.map((s) => nomes.find((n) => n.slug === s)?.nome.split(" (")[0] ?? s).join(", ") : "nenhum"}</strong></p>
          <form action={encerrarOutrasSessoes}>
            <BotaoConfirmar rotulo="Sair de todos os outros dispositivos" classe="sec" perigo={false} titulo="Sair dos outros dispositivos" confirmar="Sair dos outros"
              texto="As sessões abertas em outros computadores e celulares são encerradas. Esta continua aberta." />
          </form>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h2>Atividade recente</h2>
        <div className="tabela"><table>
          <thead><tr><th>Quando</th><th>Evento</th><th>Detalhe</th><th>IP</th></tr></thead>
          <tbody>{acessos.map((a, i) => (
            <tr key={i}><td>{new Date(a.criado_em + "Z").toLocaleString("pt-BR")}</td><td>{rotuloEvento(a.evento)}</td><td>{a.detalhe ?? ""}</td><td className="muted">{a.ip ?? ""}</td></tr>
          ))}</tbody>
        </table></div>
      </div>
    </>
  );
}
