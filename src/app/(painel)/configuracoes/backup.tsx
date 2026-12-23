import type { DatabaseSync } from "node:sqlite";
import { BotaoConfirmar, MenuMais } from "@/components/acoes";
import { Ajuda } from "@/components/ui";
import { lerConfigBackup, listarBackups, restauracaoPendente, situacaoBackup } from "@/lib/backup";
import { cancelarRestauracaoAcao, fazerBackupAgoraAcao, restaurarBackupAcao, salvarBackupAcao, testarBackupAcao } from "../acoes-backup";

const quando = (iso: string) => new Date(iso.replace(" ", "T") + "Z").toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const tamanho = (b: number | null) => (b == null ? "" : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Configurações › Backup: automático, criptografado, com teste e restauração. */
export function SecaoBackup({ db }: { db: DatabaseSync }) {
  const c = lerConfigBackup(db);
  const s = situacaoBackup(db);
  const arquivos = listarBackups(c.pasta).slice(0, 10);
  const pendente = restauracaoPendente();
  return (
    <section id="backup" className="card" style={{ marginBottom: 16, scrollMarginTop: 16 }}>
      <div className="barra">
        <h2 style={{ margin: 0 }}>Backup <Ajuda texto="Um arquivo único (.czbak), criptografado com a senha do backup, com o banco da Central, o config.env, a chave dos segredos e os dados antigos de atendimento, se ainda existirem. Sem a senha ninguém abre — nem você." /></h2>
        <div className="linha" style={{ flexWrap: "nowrap" }}>
          <form action={fazerBackupAgoraAcao}><button type="submit" disabled={!c.senha || !c.pasta}>Fazer backup agora</button></form>
          <MenuMais>
            <form action={testarBackupAcao}><button type="submit" className="sec" disabled={!arquivos.length}>Testar o último backup</button></form>
            <a className="btn sec" href="/configuracoes/backup">Baixar só o banco (.db)</a>
          </MenuMais>
        </div>
      </div>

      {pendente && (
        <div className="aviso erro" style={{ marginTop: 12 }}>
          Restauração de <strong>{pendente.origem}</strong> preparada. <strong>Feche a Central e abra de novo</strong> para concluir.
          <form action={cancelarRestauracaoAcao} style={{ display: "inline", marginLeft: 8 }}><button type="submit" className="mini sec">Cancelar restauração</button></form>
        </div>
      )}
      {s.alerta && !pendente && <div className={`aviso${s.ultimaTentativa && !s.ultimaTentativa.ok ? " erro" : ""}`} style={{ marginTop: 12 }}>{s.alerta}</div>}

      <p style={{ margin: "12px 0" }}>
        Último backup: <strong>{s.ultimo ? quando(s.ultimo.criado_em) : "nenhum"}</strong>
        {s.ultimo && <span className="muted"> · {tamanho(s.ultimo.tamanho)} · {s.ultimo.testado_em ? `testado em ${quando(s.ultimo.testado_em)}` : "ainda não testado"}</span>}
        {c.ligado ? <span className="muted"> · automático todo dia às {c.hora}</span> : <span className="tag warn" style={{ marginLeft: 8 }}>Automático desligado</span>}
      </p>

      <details open={!c.senha || !c.pasta}>
        <summary className="btn sec mini">Ajustar backup</summary>
        <form action={salvarBackupAcao} className="linha campos" style={{ marginTop: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className="check"><input type="checkbox" name="ligado" value="1" defaultChecked={c.ligado} /> Backup automático todo dia</label>
          <label>Hora<input type="time" name="hora" defaultValue={c.hora} required style={{ width: 120 }} /></label>
          <label>Manter os últimos<input type="number" name="manter" min={1} max={365} defaultValue={c.manter} style={{ width: 90 }} /></label>
          <label style={{ flex: "1 1 360px" }}>Pasta do backup (Google Drive, OneDrive…) <Ajuda texto="Uma pasta sincronizada com a nuvem, por exemplo C:\Users\Voce\OneDrive\Backup Central. A Central grava ali e o Drive/OneDrive manda para a nuvem." />
            <input name="pasta" defaultValue={c.pasta} placeholder="C:\Users\Voce\OneDrive\Backup Central" /></label>
          <label style={{ flex: "1 1 260px" }}>Pendrive (opcional)<input name="pendrive" defaultValue={c.pendrive} placeholder="E:\Backup Central" /></label>
          <label>Senha do backup{c.senha ? " (em branco = manter)" : ""}<input type="password" name="senha" minLength={10} autoComplete="new-password" required={!c.senha} /></label>
          <label>Repita a senha<input type="password" name="senha2" minLength={10} autoComplete="new-password" required={!c.senha} /></label>
          <button type="submit">Salvar</button>
        </form>
        <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>Anote a senha do backup fora do computador. Sem ela, o backup não abre.</p>
      </details>

      {arquivos.length > 0 && (
        <div className="tabela" style={{ marginTop: 12 }}><table>
          <thead><tr><th>Backup</th><th>Data</th><th style={{ textAlign: "right" }}>Tamanho</th><th /></tr></thead>
          <tbody>{arquivos.map((a) => (
            <tr key={a.nome}>
              <td><code style={{ fontSize: 12 }}>{a.nome}</code></td>
              <td>{a.criado.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</td>
              <td style={{ textAlign: "right" }}>{tamanho(a.tamanho)}</td>
              <td style={{ textAlign: "right" }}>
                <form action={testarBackupAcao}><input type="hidden" name="arquivo" value={a.arquivo} /><button type="submit" className="mini sec">Testar</button></form>
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}

      <details style={{ marginTop: 12 }}>
        <summary className="btn sec mini">Restaurar um backup…</summary>
        <form action={restaurarBackupAcao} className="linha campos" style={{ marginTop: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          {arquivos.length > 0 && (
            <label>Backup<select name="arquivo" defaultValue={arquivos[0].arquivo}>{arquivos.map((a) => <option key={a.nome} value={a.arquivo}>{a.nome}</option>)}</select></label>
          )}
          <label style={{ flex: "1 1 300px" }}>Ou o caminho de outro arquivo<input name="outro" placeholder="E:\Backup Central\central-backup-....czbak" /></label>
          <label>Senha desse backup<input type="password" name="senha" required autoComplete="off" /></label>
          <BotaoConfirmar rotulo="Restaurar" classe="perigo" titulo="Restaurar backup" confirmar="Restaurar"
            texto="Antes, a Central faz um backup do estado atual. Depois confere o arquivo escolhido e deixa a troca pronta: ela acontece quando você fechar e abrir a Central de novo. O que entrou depois desse backup deixa de aparecer (fica no backup de segurança)." />
        </form>
      </details>
    </section>
  );
}
