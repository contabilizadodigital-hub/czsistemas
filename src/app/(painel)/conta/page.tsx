import { exigirLogin } from "@/lib/auth";
import { BotaoConfirmar } from "@/components/acoes";
import { getDb } from "@/lib/db";
import { PAPEIS, rotuloEvento, sistemasLiberados } from "@/lib/usuarios";
import { Aviso, Ajuda } from "@/components/ui";
import {
  comecarDuasEtapas, confirmarDuasEtapasAcao, desligarDuasEtapas, encerrarOutrasSessoes, gerarCodigosAcao, trocarMinhaSenha,
} from "../acoes-usuarios";
import QRCode from "qrcode";
import { FormCodigos } from "@/components/acesso";
import { lerConfig } from "@/lib/config";
import { codigosRestantes, duasEtapasAtiva, duasEtapasObrigatoria, duasEtapasPendente, iniciarDuasEtapas } from "@/lib/acesso";

export default async function Conta({ searchParams }: { searchParams: Promise<{ msg?: string; trocar?: string; duas?: string }> }) {
  const u = await exigirLogin();
  const { msg, trocar, duas } = await searchParams;
  const db = getDb();
  const escritorio = lerConfig(db, "escritorio_nome") || "Central do Escritório";
  const ativa = duasEtapasAtiva(db, u.id);
  const obrigatoria = duasEtapasObrigatoria(u.papel);
  const restantes = codigosRestantes(db, u.id);
  // administrador sem a verificação: já mostra o QR (é obrigatória)
  let pendente = !ativa ? duasEtapasPendente(db, u.id, escritorio) : null;
  if (!ativa && !pendente && !u.trocar_senha && (obrigatoria || duas)) pendente = iniciarDuasEtapas(db, u.id, escritorio);
  const qr = pendente ? await QRCode.toString(pendente.uri, { type: "svg", margin: 0, errorCorrectionLevel: "M" }) : "";
  const lib = sistemasLiberados(u);
  const nomes = (db.prepare(`SELECT slug, nome FROM sistemas`).all() as { slug: string; nome: string }[]);
  const acessos = db.prepare(`SELECT evento, detalhe, ip, criado_em FROM auditoria WHERE usuario_id = ? OR email = ? ORDER BY id DESC LIMIT 15`)
    .all(u.id, u.email) as Record<string, string>[];
  return (
    <>
      <h1>Minha conta</h1>
      <p className="sub">{u.nome} · {u.email} · {PAPEIS[u.papel].nome}</p>
      {Boolean(trocar || u.trocar_senha) && !msg && <div className="aviso">Defina uma senha sua antes de continuar (a atual é temporária).</div>}
      {!u.trocar_senha && obrigatoria && !ativa && !msg && <div className="aviso">Administrador precisa da verificação em duas etapas. Leia o QR abaixo com o aplicativo autenticador do celular.</div>}
      <Aviso msg={msg} />
      {pendente && !u.trocar_senha && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Verificação em duas etapas <Ajuda texto="Além da senha, a Central pede um código de 6 números que muda a cada 30 segundos no seu celular. Funciona com Google Authenticator, Microsoft Authenticator ou similar (gratuitos)." /></h2>
          <div className="linha" style={{ alignItems: "flex-start", gap: 24, flexWrap: "wrap" }}>
            <div className="qr-2etapas" dangerouslySetInnerHTML={{ __html: qr }} />
            <div style={{ flex: 1, minWidth: 260 }}>
              <ol style={{ marginTop: 0, paddingLeft: 18, lineHeight: 1.7 }}>
                <li>No celular, abra o aplicativo autenticador e toque em <strong>+</strong> › <strong>Ler código QR</strong>.</li>
                <li>Sem câmera? Escolha <strong>Inserir chave</strong> e digite: <code>{pendente.chave}</code></li>
                <li>Digite abaixo o código de 6 números que aparecer.</li>
              </ol>
              <FormCodigos acao={confirmarDuasEtapasAcao} botao="Ativar" escritorio={escritorio} email={u.email}>
                <label>Código do aplicativo<input name="codigo" required inputMode="numeric" autoComplete="one-time-code" maxLength={7} pattern="[0-9 ]{6,7}" /></label>
              </FormCodigos>
            </div>
          </div>
        </div>
      )}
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
          <form action={encerrarOutrasSessoes} style={{ marginBottom: 16 }}>
            <BotaoConfirmar rotulo="Sair de todos os outros dispositivos" classe="sec" perigo={false} titulo="Sair dos outros dispositivos" confirmar="Sair dos outros"
              texto="As sessões abertas em outros computadores e celulares são encerradas. Esta continua aberta." />
          </form>
          <h2 style={{ marginTop: 8 }}>Recuperação de acesso <Ajuda texto="Códigos de uso único para entrar sem o celular ou trocar a senha esquecida (tela de entrada › Esqueci a senha). Guarde fora do computador." /></h2>
          <p style={{ marginTop: 0 }}>
            Duas etapas: <strong>{ativa ? "ativa" : "desligada"}</strong>
            {" · "}Códigos de recuperação: <strong>{restantes ? `${restantes} sem usar` : "nenhum"}</strong>
          </p>
          {!restantes && !u.trocar_senha && <div className="aviso">Gere seus códigos de recuperação: sem eles, só outro administrador consegue trocar sua senha.</div>}
          <details>
            <summary className="btn sec">{restantes ? "Gerar novos códigos" : "Gerar códigos"}</summary>
            <div style={{ marginTop: 10 }}>
              <FormCodigos acao={gerarCodigosAcao} botao="Gerar e mostrar" escritorio={escritorio} email={u.email}>
                {restantes > 0 && <p className="muted" style={{ margin: 0 }}>Os códigos antigos deixam de valer.</p>}
                <label>Sua senha<input type="password" name="senha" required autoComplete="current-password" /></label>
              </FormCodigos>
            </div>
          </details>
          {!ativa && !pendente && !u.trocar_senha && (
            <form action={comecarDuasEtapas} style={{ marginTop: 10 }}><button type="submit" className="sec">Ativar verificação em duas etapas</button></form>
          )}
          {ativa && !obrigatoria && (
            <details style={{ marginTop: 10 }}>
              <summary className="btn sec">Desligar duas etapas</summary>
              <form action={desligarDuasEtapas} className="linha" style={{ marginTop: 10 }}>
                <input type="password" name="senha" required placeholder="Sua senha" autoComplete="current-password" />
                <button type="submit" className="perigo">Desligar</button>
              </form>
            </details>
          )}
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h2>Atividade recente</h2>
        <div className="tabela"><table>
          <thead><tr><th>Quando</th><th>Evento</th><th>Detalhe</th><th>IP</th></tr></thead>
          <tbody>{acessos.map((a, i) => (
            <tr key={i}><td>{new Date(a.criado_em + "Z").toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</td><td>{rotuloEvento(a.evento)}</td><td>{a.detalhe ?? ""}</td><td className="muted">{a.ip ?? ""}</td></tr>
          ))}</tbody>
        </table></div>
      </div>
    </>
  );
}
