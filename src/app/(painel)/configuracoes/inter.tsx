import { plural } from "@/lib/util";
import type { DatabaseSync } from "node:sqlite";
import { CampoArquivo } from "@/components/campos";
import { BotaoConfirmar } from "@/components/acoes";
import { infoCredenciaisInter, lerInter } from "@/lib/inter/servico";
import { removerCredenciaisInterAcao, salvarConfigInterAcao, salvarCredenciaisInterAcao, testarConexaoInter, trocarAmbienteInter } from "../acoes-inter";

const dataBr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/** Seção Configurações › Banco Inter (boleto com Pix). */
export function SecaoInter({ db }: { db: DatabaseSync }) {
  const c = lerInter(db);
  const cred = infoCredenciaisInter(db);
  const sandbox = c.ambiente === "sandbox";
  return (
    <section id="inter" className="card" style={{ marginBottom: 16, scrollMarginTop: 16 }}>
      <h2 style={{ marginBottom: 4 }}>Banco Inter — boleto com Pix</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Gera o boleto com Pix de uma fatura no Inter e, quando você clica em “Buscar pagamentos no Inter”, mostra o que o banco confirmou.
        A baixa é sempre um clique seu.
      </p>

      <div className={sandbox ? "aviso" : "aviso erro"}>
        Ambiente: <strong>{sandbox ? "Sandbox (testes)" : "Produção"}</strong>{sandbox ? " — cobranças de teste, sem valor." : " — cobranças reais."}
      </div>

      <h3 style={{ margin: "18px 0 8px" }}>Credenciais da integração</h3>
      {cred ? (
        <div className="linha" style={{ alignItems: "center", gap: 16 }}>
          <div>
            <strong>Client ID {cred.clientId.slice(0, 8)}…</strong>
            <div className="muted" style={{ fontSize: 13 }}>
              {cred.titular ? `${cred.titular} · ` : ""}certificado válido até {cred.validoAte ? dataBr(cred.validoAte) : "—"}
              {cred.diasParaVencer !== null && cred.diasParaVencer < 0 ? <span className="tag bad" style={{ marginLeft: 6 }}>Vencido</span>
                : cred.diasParaVencer !== null && cred.diasParaVencer <= 30 ? <span className="tag warn" style={{ marginLeft: 6 }}>Vence em {plural(cred.diasParaVencer, "dia")}</span> : null}
            </div>
          </div>
          <form action={testarConexaoInter}><button className="sec" type="submit">Testar conexão</button></form>
          <form action={removerCredenciaisInterAcao}><BotaoConfirmar rotulo="Remover credenciais" titulo="Remover credenciais do Inter" confirmar="Remover"
            texto="O Client Secret, o certificado e a chave são apagados da Central. As cobranças já geradas continuam no Inter." /></form>
        </div>
      ) : <p className="muted" style={{ margin: "0 0 8px" }}>Nenhuma credencial guardada.</p>}
      <form action={salvarCredenciaisInterAcao} className="linha" style={{ marginTop: 10 }}>
        <label>Client ID<input name="client_id" autoComplete="off" required defaultValue={cred?.clientId ?? ""} /></label>
        <label>Client Secret<input type="password" name="client_secret" autoComplete="off" required /></label>
        <CampoArquivo rotulo="Certificado (.crt)" name="crt" accept=".crt,.pem" required />
        <CampoArquivo rotulo="Chave (.key)" name="key" accept=".key,.pem" required />
        <button type="submit">{cred ? "Trocar credenciais" : "Enviar credenciais"}</button>
      </form>
      <p className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
        No Internet Banking do Inter: Integrar › Nova integração, com as permissões de <strong>Cobrança</strong> (leitura e escrita). Baixe a chave e o certificado
        da mesma integração. Tudo fica criptografado na Central; não aparece na tela, nos registros nem no backup em texto.
        {sandbox ? " Para testar, use as credenciais da integração de Sandbox." : ""}
      </p>

      <h3 style={{ margin: "20px 0 8px" }}>Opções</h3>
      <form action={salvarConfigInterAcao} className="linha">
        <label>Conta corrente (opcional)<input name="conta_corrente" inputMode="numeric" defaultValue={c.conta_corrente} placeholder="só se tiver mais de uma" style={{ width: 170 }} /></label>
        <label>Dias para o banco baixar após o vencimento<input type="number" name="dias_agenda" min={0} max={60} defaultValue={c.dias_agenda} style={{ width: 120 }} /></label>
        <label style={{ flex: 1, minWidth: 260 }}>Mensagem no boleto (opcional)<input name="mensagem" maxLength={78} defaultValue={c.mensagem} placeholder="Ex.: Honorários contábeis" /></label>
        <button type="submit">Salvar opções</button>
      </form>

      <h3 style={{ margin: "24px 0 8px" }}>Trocar ambiente</h3>
      <form action={trocarAmbienteInter} className="linha" style={{ alignItems: "center" }}>
        <input type="hidden" name="ambiente" value={sandbox ? "producao" : "sandbox"} />
        <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <input type="checkbox" name="confirmo" value="sim" required />
          {sandbox ? "Entendo que em Produção as cobranças são reais." : "Voltar para o sandbox (testes)."}
        </label>
        <button className={sandbox ? "perigo" : "sec"} type="submit">{sandbox ? "Ligar Produção" : "Voltar para testes"}</button>
      </form>
    </section>
  );
}
