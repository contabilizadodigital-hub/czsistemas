import type { DatabaseSync } from "node:sqlite";
import { BotaoConfirmar } from "@/components/acoes";
import { lerAssinatura, tokensAssinatura } from "@/lib/propostas";
import { dataBR } from "@/lib/util";
import { escolherProvedorAssinaturaAcao, guardarTokenAssinaturaAcao, removerTokenAssinaturaAcao, salvarAssinaturaAcao, trocarAmbienteAssinaturaAcao } from "../acoes-propostas";

/** Seção Configurações › Assinatura eletrônica: gov.br (gratuito, padrão) ou ZapSign (pago). */
export function SecaoAssinatura({ db }: { db: DatabaseSync }) {
  const c = lerAssinatura(db);
  const tokens = tokensAssinatura(db);
  const sandbox = c.ambiente === "sandbox";
  const atual = tokens[c.ambiente];
  const govbr = c.provedor === "govbr";
  return (
    <section id="assinatura" className="card" style={{ marginBottom: 16, scrollMarginTop: 16 }}>
      <h2 style={{ marginBottom: 4 }}>Assinatura eletrônica</h2>
      <form action={escolherProvedorAssinaturaAcao} className="linha" style={{ alignItems: "center", marginBottom: 8 }}>
        <label>Assinar contratos por
          <select name="provedor" defaultValue={c.provedor}>
            <option value="govbr">gov.br (gratuito)</option>
            <option value="zapsign">ZapSign (pago, por API)</option>
          </select>
        </label>
        <button className="sec" type="submit">Usar</button>
      </form>

      {govbr ? (
        <p className="muted" style={{ marginTop: 0 }}>
          A Central gera o contrato em PDF. O cliente baixa pelo link da proposta, assina de graça com a conta gov.br
          em <a href="https://assinador.iti.br" target="_blank" rel="noreferrer">assinador.iti.br</a> e devolve pelo mesmo link.
          Você confere em <a href="https://validar.iti.gov.br" target="_blank" rel="noreferrer">validar.iti.gov.br</a> e clica em “Assinatura conferida”.
        </p>
      ) : (<>
      <p className="muted" style={{ marginTop: 0 }}>
        Com a proposta aceita, gera o contrato na ZapSign. A ZapSign não manda nada sozinha: você envia o link de assinatura.
      </p>

      <div className={sandbox ? "aviso" : "aviso erro"}>
        Ambiente: <strong>{sandbox ? "Sandbox (testes)" : "Produção"}</strong>{sandbox ? " — contratos de teste, sem validade." : " — contratos reais."}
      </div>

      <h3 style={{ margin: "18px 0 8px" }}>Token da API ({sandbox ? "sandbox" : "produção"})</h3>
      {atual ? (
        <div className="linha" style={{ alignItems: "center", gap: 16 }}>
          <span>Token guardado em {dataBR(atual)} <span className="tag ok">conectado</span></span>
          <form action={removerTokenAssinaturaAcao}><input type="hidden" name="ambiente" value={c.ambiente} />
            <BotaoConfirmar rotulo="Remover token" titulo="Remover token da ZapSign" confirmar="Remover"
              texto="O token é apagado da Central. Os contratos já gerados continuam na ZapSign." /></form>
        </div>
      ) : <p className="muted" style={{ margin: "0 0 8px" }}>Nenhum token guardado para este ambiente.</p>}
      <form action={guardarTokenAssinaturaAcao} className="linha" style={{ marginTop: 10 }}>
        <input type="hidden" name="ambiente" value={c.ambiente} />
        <label style={{ minWidth: 320 }}>Token da API<input type="password" name="token" autoComplete="off" required /></label>
        <button type="submit">{atual ? "Trocar token" : "Guardar token"}</button>
      </form>
      <p className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
        Na ZapSign: Configurações › Integrações › API ZapSign{sandbox ? " (na conta do sandbox, sandbox.app.zapsign.com.br)" : ""}.
        O token do sandbox não vale em produção. Fica criptografado; não aparece na tela nem nos registros.
      </p>

      </>)}

      <h3 style={{ margin: "20px 0 8px" }}>Cláusulas do contrato</h3>
      <form action={salvarAssinaturaAcao}>
        <textarea name="clausulas" rows={6} defaultValue={c.clausulas} maxLength={20000} style={{ width: "100%" }}
          placeholder="Seu texto (prazo, rescisão, obrigações...). Entra no contrato depois do plano, do valor e do escopo da proposta." />
        <button type="submit" style={{ marginTop: 8 }}>Salvar cláusulas</button>
      </form>

      {!govbr && <>
      <h3 style={{ margin: "24px 0 8px" }}>Trocar ambiente</h3>
      <form action={trocarAmbienteAssinaturaAcao} className="linha" style={{ alignItems: "center" }}>
        <input type="hidden" name="ambiente" value={sandbox ? "producao" : "sandbox"} />
        <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <input type="checkbox" name="confirmo" value="sim" required />
          {sandbox ? "Entendo que em Produção os contratos são reais e a ZapSign cobra pelo plano de API." : "Voltar para o sandbox (testes)."}
        </label>
        <button className={sandbox ? "perigo" : "sec"} type="submit">{sandbox ? "Ligar Produção" : "Voltar para testes"}</button>
      </form>
      </>}
    </section>
  );
}
