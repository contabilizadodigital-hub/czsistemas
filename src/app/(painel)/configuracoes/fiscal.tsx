import { plural } from "@/lib/util";
import type { DatabaseSync } from "node:sqlite";
import { CampoArquivo } from "@/components/campos";
import { BotaoConfirmar } from "@/components/acoes";
import { formatarDocumento } from "@/lib/formatos";
import { infoCertificado } from "@/lib/nfse/certificado";
import { faltasFiscais, lerFiscal, leiauteDo } from "@/lib/nfse/servico";
import { NOME_AMBIENTE } from "@/lib/nfse/tipos";
import { apagarCertificado, enviarCertificado, salvarFiscal, testarConexaoNfse, trocarAmbiente, trocarAmbienteNfe } from "../acoes-fiscal";
import { lerConfig } from "@/lib/config";
import { clientesComCertificado, NOME_AMBIENTE_NFE } from "@/lib/nfe-distribuicao";
import { Ajuda } from "@/components/ui";
import { CampoDocumento } from "@/components/cadastro";

const dataBr = (iso: string) => new Date(iso).toLocaleDateString("pt-BR");

/** Seção Configurações › Fiscal (NFS-e Nacional). */
export function SecaoFiscal({ db }: { db: DatabaseSync }) {
  const c = lerFiscal(db);
  const cert = infoCertificado(db);
  const faltas = faltasFiscais(db);
  const prox = (db.prepare(`SELECT proximo FROM nfse_sequencia WHERE ambiente = ? AND serie = ?`).get(c.ambiente, c.serie) as { proximo: number } | undefined)?.proximo ?? 1;
  const rtc = leiauteDo(c.ambiente) === "rtc";
  const nfeAmb = lerConfig(db, "nfe_dist_ambiente");
  const nfeClientes = clientesComCertificado(db).length;
  const testes = db.prepare(`SELECT SUM(status IN ('emitida','cancelada')) AS e, SUM(status = 'cancelada') AS c FROM nfse_notas WHERE ambiente = '2'`).get() as { e: number | null; c: number | null };

  return (
    <section id="fiscal" className="card" style={{ marginBottom: 16, scrollMarginTop: 16 }}>
      <h2 style={{ marginBottom: 4 }}>Fiscal — NFS-e Nacional</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Dados para emitir a nota dos honorários pelo Emissor Nacional. A Central monta e mostra a nota; você confere e clica em emitir.
      </p>

      <div className={c.ambiente === "2" ? "aviso" : "aviso erro"} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <span>Ambiente: <strong>{NOME_AMBIENTE[c.ambiente]}</strong>{c.ambiente === "2" ? " — notas sem valor fiscal." : " — notas com valor fiscal."}</span>
      </div>

      {faltas.length > 0 && (
        <p className="muted" style={{ margin: "8px 0 0" }}>Falta para emitir: <strong>{faltas.join(", ")}</strong>.</p>
      )}

      <h3 style={{ margin: "18px 0 8px" }}>Certificado digital A1</h3>
      {cert ? (
        <div className="linha" style={{ alignItems: "center", gap: 16 }}>
          <div>
            <strong>{cert.titular}</strong>
            <div className="muted" style={{ fontSize: 13 }}>
              {cert.documento ? `CNPJ ${formatarDocumento(cert.documento)} · ` : ""}válido até {dataBr(cert.validoAte)}
              {cert.diasParaVencer < 0 ? <span className="tag bad" style={{ marginLeft: 6 }}>Vencido</span>
                : cert.diasParaVencer <= 30 ? <span className="tag warn" style={{ marginLeft: 6 }}>Vence em {plural(cert.diasParaVencer, "dia")}</span> : null}
            </div>
          </div>
          <form action={testarConexaoNfse}><button className="sec" type="submit">Testar conexão</button></form>
          <form action={apagarCertificado}><BotaoConfirmar rotulo="Remover certificado" titulo="Remover certificado" confirmar="Remover"
            texto="O certificado e a senha são apagados da Central. Para emitir ou cancelar notas, será preciso enviar o .pfx de novo." /></form>
        </div>
      ) : (
        <p className="muted" style={{ margin: "0 0 8px" }}>Nenhum certificado guardado.</p>
      )}
      <form action={enviarCertificado} className="linha" style={{ marginTop: 10 }}>
        <CampoArquivo rotulo="Arquivo (.pfx ou .p12)" name="pfx" accept=".pfx,.p12,application/x-pkcs12" required />
        <label>Senha do certificado<input type="password" name="senha" autoComplete="off" required /></label>
        <button type="submit">{cert ? "Trocar certificado" : "Enviar certificado"}</button>
      </form>
      <p className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
        O certificado e a senha ficam criptografados no servidor da Central. Não aparecem na tela, nos registros nem no backup em texto.
      </p>

      <form action={salvarFiscal} data-aviso-saida="">
        <h3 style={{ margin: "20px 0 8px" }}>Escritório (prestador)</h3>
        <div className="linha">
          <CampoDocumento name="cnpj" rotulo="CNPJ" defaultValue={c.cnpj} />
          <label style={{ flex: 1, minWidth: 240 }}>Razão social<input name="razao_social" defaultValue={c.razao_social} maxLength={150} /></label>
          <label>Inscrição municipal<input name="im" defaultValue={c.im} inputMode="numeric" style={{ width: 150 }} /></label>
        </div>
        <div className="linha">
          <label>Município (código IBGE)<input name="municipio_ibge" defaultValue={c.municipio_ibge} inputMode="numeric" maxLength={7} placeholder="7 dígitos" style={{ width: 140 }} /></label>
          <label>Cidade<input name="municipio_nome" defaultValue={c.municipio_nome} maxLength={80} /></label>
          <label>UF<input name="uf" defaultValue={c.uf} maxLength={2} style={{ width: 60 }} /></label>
        </div>
        <div className="linha">
          <label>Situação no Simples Nacional
            <select name="op_simples" defaultValue={c.op_simples}>
              <option value="1">Não optante</option><option value="2">MEI</option><option value="3">ME/EPP (optante)</option>
            </select>
          </label>
          <label style={{ flex: 1, minWidth: 260 }}>Regime de apuração (só ME/EPP)
            <select name="reg_ap_trib_sn" defaultValue={c.reg_ap_trib_sn || "1"}>
              <option value="1">Tributos federais e municipal pelo Simples</option>
              <option value="2">Federais pelo Simples e ISS por fora</option>
              <option value="3">Federais e municipal por fora do Simples</option>
            </select>
          </label>
          <label>Regime especial
            <select name="reg_esp_trib" defaultValue={c.reg_esp_trib}>
              {[["0", "Nenhum"], ["1", "Ato cooperado"], ["2", "Estimativa"], ["3", "Microempresa municipal"], ["4", "Notário ou registrador"],
                ["5", "Profissional autônomo"], ["6", "Sociedade de profissionais"], ["9", "Outros"]].map(([v, n]) => <option key={v} value={v}>{n}</option>)}
            </select>
          </label>
        </div>

        <h3 style={{ margin: "20px 0 8px" }}>Serviço</h3>
        <div className="linha">
          <label>Código de tributação nacional<input name="c_trib_nac" defaultValue={c.c_trib_nac} inputMode="numeric" maxLength={6} placeholder="6 dígitos" style={{ width: 140 }} /></label>
          <label>Código municipal (opcional)<input name="c_trib_mun" defaultValue={c.c_trib_mun} inputMode="numeric" maxLength={3} style={{ width: 110 }} /></label>
          <label>{rtc ? "NBS (obrigatório com IBS/CBS)" : "NBS (opcional)"}<input name="c_nbs" defaultValue={c.c_nbs} inputMode="numeric" maxLength={9} style={{ width: 130 }} /></label>
          <label>Alíquota do ISS (%)<input name="aliquota_iss" defaultValue={c.aliquota_iss} inputMode="decimal" placeholder="vazio = não informar" style={{ width: 150 }} /></label>
          <label>Retenção do ISS
            <select name="tp_ret_issqn" defaultValue={c.tp_ret_issqn}>
              <option value="1">Não retido</option><option value="2">Retido pelo tomador</option><option value="3">Retido pelo intermediário</option>
            </select>
          </label>
          <label>Tributos aproximados do Simples (%)<input name="p_tot_trib_sn" defaultValue={c.p_tot_trib_sn} inputMode="decimal" placeholder="ex.: 6" style={{ width: 120 }} /></label>
        </div>
        <label className="campo" style={{ marginTop: 10 }}>Descrição padrão do serviço
          <textarea name="descricao_servico" rows={2} defaultValue={c.descricao_servico} maxLength={1000} style={{ width: "100%" }} />
        </label>
        <p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>
          Use {"{competencia}"} para o mês e {"{cliente}"} para o nome. Cada cliente ou assinatura pode ter uma descrição própria na ficha.
        </p>

        <h3 style={{ margin: "20px 0 8px" }}>IBS/CBS (reforma tributária){!rtc && <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}> — usado em produção restrita</span>}</h3>
        <div className="linha">
          <label>CST<input name="ibscbs_cst" defaultValue={c.ibscbs_cst} inputMode="numeric" maxLength={3} placeholder="3 dígitos" style={{ width: 100 }} /></label>
          <label>cClassTrib<input name="ibscbs_cclass" defaultValue={c.ibscbs_cclass} inputMode="numeric" maxLength={6} placeholder="6 dígitos" style={{ width: 120 }} /></label>
          <label>Indicador da operação (cIndOp)<input name="ibscbs_cindop" defaultValue={c.ibscbs_cindop} inputMode="numeric" maxLength={6} placeholder="6 dígitos" style={{ width: 140 }} /></label>
          <label>Uso ou consumo pessoal
            <select name="ibscbs_indfinal" defaultValue={c.ibscbs_indfinal}>
              <option value="">Não informar</option><option value="0">Não</option><option value="1">Sim</option>
            </select>
          </label>
        </div>
        <p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>Os códigos vêm da tabela oficial “CST e cClassTrib” (Portal da NFS-e / calculadora em consumo.tributos.gov.br). O cClassTrib começa pelo CST. Sem tributação de IBS/CBS (CST 400, 410 ou 820), deixe o cIndOp vazio. Desde 01/10/2026 o grupo é obrigatório no leiaute 1.02.</p>

        <h3 style={{ margin: "20px 0 8px" }}>Emissão</h3>
        <div className="linha">
          <label>Série da DPS<input name="serie" defaultValue={c.serie} inputMode="numeric" style={{ width: 90 }} /></label>
          <label>Próximo número da DPS<input name="proximo_dps" defaultValue={prox} inputMode="numeric" style={{ width: 120 }} /></label>
          <label style={{ flex: 1, minWidth: 260 }}>Preparar notas automaticamente
            <select name="emissao_auto" defaultValue={c.emissao_auto}>
              <option value="nao">Não (só pelo botão da fatura)</option>
              <option value="ao_baixar">Ao dar baixa na fatura — entra na fila “Notas para emitir”</option>
              <option value="ao_gerar">Ao gerar a fatura — entra na fila “Notas para emitir”</option>
            </select>
          </label>
        </div>
        <p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>A fila só junta as notas; nada é emitido sem você confirmar.</p>
        <label className="campo" style={{ marginTop: 10 }}>Mensagem para enviar a nota ao cliente
          <textarea name="modelo_envio" rows={3} defaultValue={c.modelo_envio} maxLength={2000} style={{ width: "100%" }} />
        </label>
        <p className="muted" style={{ fontSize: 13, margin: "4px 0 10px" }}>Variáveis: {"{nome} {numero} {competencia} {valor} {chave}"}.</p>
        <button type="submit">Salvar dados fiscais</button>
      </form>

      <h3 style={{ margin: "24px 0 8px" }}>Trocar ambiente</h3>
      <form action={trocarAmbiente} className="linha" style={{ alignItems: "center" }}>
        <input type="hidden" name="ambiente" value={c.ambiente === "2" ? "1" : "2"} />
        {c.ambiente === "2" ? (
          <>
            <span className="muted" style={{ flexBasis: "100%" }}>
              Antes da Produção: emita e cancele pelo menos uma nota de teste.
              {" "}Feito: {testes.e ? "✔ emitida" : "✘ emitida"} · {testes.c ? "✔ cancelada" : "✘ cancelada"}.
            </span>
            <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <input type="checkbox" name="confirmo" value="sim" required /> Entendo que em Produção as notas têm valor fiscal.
            </label>
            <button className="perigo" type="submit" disabled={!testes.e || !testes.c}>Ligar Produção</button>
          </>
        ) : (
          <>
            <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <input type="checkbox" name="confirmo" value="sim" required /> Voltar para produção restrita (testes).
            </label>
            <button className="sec" type="submit">Voltar para testes</button>
          </>
        )}
      </form>

      {(nfeClientes > 0 || nfeAmb === "1") && (<>
        <h3 style={{ margin: "24px 0 8px" }}>NF-e dos clientes (SEFAZ) <Ajuda texto="Busca das NF-e dos clientes que deram o certificado A1 (Documentos › Arquivos recebidos e ficha do cliente). Em homologação a SEFAZ só devolve documentos de teste." /></h3>
        <form action={trocarAmbienteNfe} className="linha" style={{ alignItems: "center" }}>
          <input type="hidden" name="ambiente" value={nfeAmb === "2" ? "1" : "2"} />
          <span>Ambiente: <strong>{NOME_AMBIENTE_NFE[nfeAmb]}</strong> · {plural(nfeClientes, "cliente")} com certificado.</span>
          <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <input type="checkbox" name="confirmo" value="sim" required /> {nfeAmb === "2" ? "Entendo que em Produção a Central busca as notas reais dos clientes." : "Voltar para homologação (testes)."}
          </label>
          <button className={nfeAmb === "2" ? "perigo" : "sec"} type="submit">{nfeAmb === "2" ? "Ligar Produção" : "Voltar para testes"}</button>
        </form>
      </>)}
    </section>
  );
}
