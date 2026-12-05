import Link from "next/link";
import { infoCredenciaisInter, resumoInter } from "@/lib/inter/servico";
import { BotaoConfirmar } from "@/components/acoes";
import { headers } from "next/headers";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { chaveApiPortal } from "@/lib/config";
import { sistemaZapflow } from "@/lib/fechados";
import { naAreaOuGeral, type Sistema } from "@/lib/financeiro";
import { Aviso, Tag } from "@/components/ui";
import { infoCertificado } from "@/lib/nfse/certificado";
import { faltasFiscais, lerFiscal, resumoNotas } from "@/lib/nfse/servico";
import { NOME_AMBIENTE } from "@/lib/nfse/tipos";
import { conectarSite, gerarSegredoWebhook, limparLog, salvarSistema, sincronizarSistema } from "../acoes";

export default async function Integracoes({ searchParams }: { searchParams: Promise<{ msg?: string; sistema?: string }> }) {
  await exigirLogin("integracoes");
  const sp = await searchParams;
  const db = getDb();
  const h = await headers();
  const base = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const sistemas = db.prepare(`SELECT * FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as unknown as Sistema[];
  const soNfse = sp.sistema === "nfse";
  const filtro = sp.sistema && !soNfse ? Number(sp.sistema) : null;
  const log = db.prepare(`
    SELECT e.*, s.nome AS sistema FROM eventos_integracao e LEFT JOIN sistemas s ON s.id = e.sistema_id
    WHERE ${naAreaOuGeral("escritorio", "e.sistema_id")} AND (? IS NULL OR e.sistema_id = ?) AND (? = 0 OR e.tipo LIKE 'nfse.%')
    ORDER BY e.id DESC LIMIT 60`).all(filtro, filtro, soNfse ? 1 : 0) as Record<string, any>[];
  const fiscal = lerFiscal(db);
  const cert = infoCertificado(db);
  const faltaNfse = faltasFiscais(db);
  const notas = resumoNotas(db);
  const apiKey = Boolean(chaveApiPortal(db));
  const zapConectado = Boolean(sistemaZapflow(db));

  return (
    <>
      <p style={{ margin: "0 0 6px" }}><Link href="/configuracoes">← Configurações</Link></p>
      <h1>Integrações</h1>
      <p className="sub">Como a Central conversa com o Portal (área do cliente + admin), o Contábil e o Minhas Finanças. Contrato completo em <code>docs/INTEGRACAO.md</code>.</p>
      <Aviso msg={sp.msg} />

      {(() => {
        const portal = sistemas.find((s) => s.slug === "portal");
        const conectado = Boolean(portal?.sso_endpoint && portal.api_token);
        const site = portal?.sso_endpoint?.replace(/\/api\/central\.php.*$/, "") ?? "https://contabilizadodigital.com";
        return (
          <div className="card" id="conectar" style={{ marginBottom: 16, borderLeft: "4px solid var(--primary)", scrollMarginTop: 70 }}>
            <div className="barra"><h2 style={{ margin: 0 }}>Site do escritório (Portal + Minhas Finanças)</h2>
              {conectado ? <span className="tag ok">Configurado</span> : <span className="tag warn">Não conectado</span>}</div>
            <p className="muted" style={{ marginTop: 0 }}>
              Liga o site em PHP: honorários (mensalidades), clientes e despesas do escritório entram como <strong>Portal</strong>;
              assinantes e cobranças entram como <strong>Minhas Finanças</strong> (os dados pessoais criptografados nunca saem do site).
              E quem tem o Portal liberado entra no painel administrativo do site já logado.
            </p>
            <form action={conectarSite} className="linha">
              <label style={{ flex: 1, minWidth: 240 }}>Endereço do site<input name="site" defaultValue={site} required /></label>
              <button type="submit">{conectado ? "Atualizar" : "Conectar site"}</button>
              {conectado && <a className="btn sec" href="/integracoes/site-config">Baixar central-config.php</a>}
            </form>
            {conectado && (
              <ol className="muted" style={{ margin: "12px 0 0", paddingLeft: 18 }}>
                <li>Envie <code>central.php</code> e <code>central-guard.php</code> (pasta <code>site/api/</code> do repositório) e o <code>central-config.php</code> baixado para a pasta <code>api/</code> do site.</li>
                <li>No fim do <code>api/config.php</code>, acrescente: <code>@include_once __DIR__ . '/central-guard.php';</code></li>
                <li>Atualize o <code>.htaccess</code> e o <code>admin.html</code> (versões em <code>site/</code>).</li>
                <li>Clique em <strong>Sincronizar agora</strong> no Portal e no Minhas Finanças abaixo.</li>
              </ol>
            )}
          </div>
        );
      })()}

      {!zapConectado && (
        <div className="card" style={{ marginBottom: 16, borderLeft: "4px solid #25D366" }}>
          <div className="barra"><h2 style={{ margin: 0 }}>ZapFlow (atendimento no WhatsApp)</h2><span className="tag warn">Não conectado</span></div>
          <p className="muted" style={{ marginTop: 0 }}>Conectado, libera no menu: Fechados no ZapFlow, Origem dos clientes, Painel do ZapFlow e os sinais de conversa em Clientes em risco.</p>
          <Link className="btn" href="/zapflow">Conectar ZapFlow</Link>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16, borderLeft: "4px solid var(--primary)" }}>
        <div className="barra"><h2 style={{ margin: 0 }}>NFS-e Nacional</h2>
          {faltaNfse.length ? <span className="tag warn">Não configurada</span> : <span className="tag ok">Pronta</span>}</div>
        <p className="muted" style={{ marginTop: 0 }}>
          Emissão da nota dos honorários pelo Emissor Nacional (Sefin Nacional), com o certificado A1 do escritório.
          Ambiente: <strong>{NOME_AMBIENTE[fiscal.ambiente]}</strong>.
          {cert && <> Certificado válido até {new Date(cert.validoAte).toLocaleDateString("pt-BR")}.</>}
        </p>
        {faltaNfse.length > 0 && <p style={{ margin: "0 0 8px" }}>Falta: {faltaNfse.join(", ")}.</p>}
        {notas.configurada && (notas.rejeitadas + notas.semResposta > 0) && (
          <p style={{ margin: "0 0 8px" }}><span className="tag bad">{notas.rejeitadas + notas.semResposta} nota(s) com problema</span> <Link href="/faturamento?nota=problema">ver no Faturamento</Link></p>
        )}
        <div className="acoes">
          <Link className="btn" href="/configuracoes#fiscal">{faltaNfse.length ? "Configurar" : "Configurações fiscais"}</Link>
          <Link className="btn sec" href="/integracoes?sistema=nfse">Ver registro da NFS-e</Link>
        </div>
      </div>

      {(() => {
        const ri = resumoInter(db);
        const cred = infoCredenciaisInter(db);
        return (
          <div className="card" style={{ marginBottom: 16, borderLeft: "4px solid var(--primary)" }}>
            <div className="barra"><h2 style={{ margin: 0 }}>Banco Inter — boleto com Pix</h2>
              {ri.configurado ? <span className="tag ok">Conectado</span> : <span className="tag warn">Não configurado</span>}</div>
            <p className="muted" style={{ marginTop: 0 }}>
              Gera o boleto com Pix da fatura no Inter e mostra os pagamentos que o banco confirmou; a baixa é um clique seu.
              Ambiente: <strong>{ri.ambiente === "producao" ? "Produção" : "Sandbox (testes)"}</strong>.
              {cred?.validoAte && <> Certificado válido até {cred.validoAte.split("-").reverse().join("/")}.</>}
            </p>
            {ri.confirmados.length > 0 && <p style={{ margin: "0 0 8px" }}><span className="tag warn">{ri.confirmados.length} pagamento(s) para dar baixa</span> <Link href="/faturamento#inter">ver no Faturamento</Link></p>}
            <div className="acoes">
              <Link className="btn" href="/configuracoes#inter">{ri.configurado ? "Configurações do Inter" : "Configurar"}</Link>
            </div>
          </div>
        );
      })()}

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>API da Central (para a área do cliente e o admin do Portal)</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Autenticação: <code>Authorization: Bearer &lt;chave&gt;</code> — {apiKey ? <Tag s="ok" /> : <span className="tag bad">Gere a chave em Configurações &gt; API do Portal</span>}
        </p>
        <div className="tabela"><table>
          <thead><tr><th>Uso</th><th>Endpoint</th></tr></thead>
          <tbody>
            <tr><td>Área do cliente: faturas e assinaturas do cliente</td><td><code>GET {base}/api/v1/clientes/{"{cpf_cnpj}"}/financeiro</code></td></tr>
            <tr><td>Admin: indicadores do mês (receita recorrente, faturado, atraso, despesas)</td><td><code>GET {base}/api/v1/resumo?competencia=AAAA-MM</code></td></tr>
            <tr><td>Admin: lista de inadimplentes</td><td><code>GET {base}/api/v1/inadimplentes</code></td></tr>
            <tr><td>Admin: dar baixa numa fatura</td><td><code>POST {base}/api/v1/faturas/{"{id}"}/baixa</code></td></tr>
            <tr><td>Monitoramento</td><td><code>GET {base}/api/v1/saude</code></td></tr>
          </tbody>
        </table></div>
      </div>

      {sistemas.map((s) => (
        <div className="card" key={s.id} style={{ marginBottom: 16, borderLeft: `4px solid ${s.cor}` }}>
          <div className="barra">
            <h2 style={{ margin: 0 }}>{s.nome}</h2>
            <div className="acoes"><Tag s={s.status} />
              <span className="muted">Última sync: {s.ultima_sync ? new Date(s.ultima_sync + "Z").toLocaleString("pt-BR") : "nunca"}</span></div>
          </div>
          <div className="grid duas">
            <div>
              <h3 style={{ fontSize: 13, margin: "0 0 8px" }}>Entrada por PULL (Central busca no sistema)</h3>
              <form action={salvarSistema} className="linha">
                <input type="hidden" name="id" value={s.id} /><input type="hidden" name="voltar" value="/integracoes" />
                <label style={{ flex: 1, minWidth: 220 }}>URL base da API<input name="api_url" defaultValue={s.api_url ?? ""}
                  placeholder={s.slug === "zapflow" ? "http://localhost:4180/api" : "https://portal.czsistemas.com.br/api"} /></label>
                <label>Token {s.api_token ? "(definido)" : ""}<input name="api_token" type="password" placeholder={s.api_token ? "•••••• manter" : "Bearer token"} /></label>
                <button className="sec" type="submit">Salvar</button>
              </form>
              {s.slug === "zapflow" && (
                <p className="muted" style={{ margin: "8px 0 0" }}>
                  O ZapFlow já tem a ponte pronta (<code>zapflow/server/central-bridge.mjs</code>). Defina <code>CENTRAL_TOKEN</code> no
                  ZapFlow e use o mesmo valor aqui. Traz contatos, contratos, contas a receber e contas a pagar.
                </p>
              )}
              <form action={sincronizarSistema} style={{ marginTop: 10 }}>
                <input type="hidden" name="id" value={s.id} />
                <button type="submit" disabled={!s.api_url}>Sincronizar agora</button>
              </form>
            </div>
            <div>
              <h3 style={{ fontSize: 13, margin: "0 0 8px" }}>Entrada por PUSH (webhook do sistema para a Central)</h3>
              <div className="campo">URL do webhook<pre style={{ margin: 0 }}>{base}/api/webhooks/{s.slug}</pre></div>
              <div className="campo" style={{ marginTop: 8 }}>Segredo HMAC (header <code>X-Central-Assinatura</code>)
                <pre style={{ margin: 0 }}>{s.webhook_secret ?? "— não gerado —"}</pre></div>
              <form action={gerarSegredoWebhook} style={{ marginTop: 10 }}>
                <input type="hidden" name="id" value={s.id} />
                <button className="sec" type="submit">{s.webhook_secret ? "Gerar novo segredo" : "Gerar segredo"}</button>
              </form>
            </div>
          </div>
        </div>
      ))}

      <div className="card">
        <div className="barra">
          <h2 style={{ margin: 0 }}>Registro de eventos</h2>
          <div className="acoes">
            <form className="linha" action="/integracoes">
              <select name="sistema" defaultValue={sp.sistema ?? ""}><option value="">Todos</option>
                {sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome.split(" (")[0]}</option>)}<option value="nfse">NFS-e</option></select>
              <button className="sec mini">Filtrar</button>
            </form>
            <form action={limparLog}><BotaoConfirmar rotulo="Limpar > 30 dias" classe="sec mini" perigo={false} titulo="Limpar registro antigo" confirmar="Limpar"
              texto="Os eventos com mais de 30 dias são apagados do registro. Os dados de clientes, faturas e notas não mudam." /></form>
          </div>
        </div>
        <div className="tabela"><table>
          <thead><tr><th>Quando</th><th>Sistema</th><th>Direção</th><th>Evento</th><th>Situação</th><th>Mensagem</th></tr></thead>
          <tbody>
            {log.length === 0 && <tr><td colSpan={6} className="muted">Nenhum evento ainda.</td></tr>}
            {log.map((e) => (
              <tr key={e.id}>
                <td>{new Date(e.criado_em + "Z").toLocaleString("pt-BR")}</td>
                <td>{e.sistema?.split(" (")[0] ?? (String(e.tipo).startsWith("nfse.") ? "NFS-e" : "—")}</td>
                <td>{e.direcao}</td>
                <td><code>{e.tipo}</code></td>
                <td><Tag s={e.status} /></td>
                <td>{e.mensagem}{e.payload && <details><summary className="muted" style={{ fontWeight: 400 }}>dados enviados</summary><pre>{e.payload}</pre></details>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>
    </>
  );
}
