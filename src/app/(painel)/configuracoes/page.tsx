import Link from "next/link";
import { BotaoConfirmar } from "@/components/acoes";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { exigirLogin } from "@/lib/auth";
import { chaveApiPortal, CORES_DESTAQUE, lerConfig, PADRAO, todasConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { ssoAtivo } from "@/lib/sso";
import { pode } from "@/lib/usuarios";
import { dataBR } from "@/lib/util";
import { Ajuda, Aviso, Tag } from "@/components/ui";
import { gerarChaveApi, restaurarCenarios, revogarChaveApi, salvarConfiguracoes, sincronizarTudoAgora } from "../acoes-config";
import { BarraSalvar, CampoChips } from "@/components/campos";
import { SecaoFiscal } from "./fiscal";
import { SecaoInter } from "./inter";
import { SecaoAssinatura } from "./assinatura";
import { SecaoBackup } from "./backup";
import { situacaoBackup } from "@/lib/backup";
import { versaoAtual } from "@/lib/atualizacao";
import { AtualizarCentral } from "./atualizar";

export const dynamic = "force-dynamic";

function quando(iso: string | null) {
  return iso ? new Date(iso + "Z").toLocaleString("pt-BR") : "nunca";
}

function Secao({ id, titulo, desc, children }: { id: string; titulo: string; desc?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="card" style={{ marginBottom: 16, scrollMarginTop: 16 }}>
      <h2 style={{ marginBottom: desc ? 4 : 12 }}>{titulo}</h2>
      {desc && <p className="muted" style={{ marginTop: 0 }}>{desc}</p>}
      {children}
    </section>
  );
}

export default async function Configuracoes({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const u = await exigirLogin();
  if (!pode(u, "integracoes")) redirect("/?msg=" + encodeURIComponent("Só administradores acessam as Configurações."));
  const { msg } = await searchParams;
  const db = getDb();
  const c = todasConfig(db);
  const chaveNova = (await cookies()).get("central_chave_api")?.value ?? null;
  const temChave = Boolean(chaveApiPortal(db));
  const chaveDoEnv = !lerConfig(db, "api_key_portal") && Boolean(process.env.CENTRAL_API_KEY);
  const sistemas = db.prepare(`SELECT slug, nome, area, api_url, ultima_sync, sso, app_url FROM sistemas ORDER BY area, id`).all() as
    { slug: string; nome: string; area: string; api_url: string | null; ultima_sync: string | null; sso: number; app_url: string | null }[];
  const ultErro = db.prepare(`SELECT s.nome, e.mensagem, e.criado_em FROM eventos_integracao e LEFT JOIN sistemas s ON s.id = e.sistema_id
                              WHERE e.status = 'erro' AND e.criado_em >= datetime('now','-1 day') ORDER BY e.id DESC LIMIT 3`).all() as Record<string, string>[];
  const usuarios = db.prepare(`SELECT SUM(ativo) a, SUM(CASE WHEN papel='admin' AND ativo=1 THEN 1 ELSE 0 END) adm FROM usuarios`).get() as { a: number; adm: number };
  const nomesCen = { pessimista: "Pessimista", base: "Base", otimista: "Otimista" } as const;

  const atalhos = [
    { href: "/usuarios", titulo: "Usuários e acessos", desc: "Equipe, papéis, sistemas liberados, bloqueio e registro de acessos." },
    { href: "/sistemas", titulo: "Sistemas", desc: "Portal, Contábil e Minhas Finanças: situação, endereço e login unificado." },
    { href: "/integracoes", titulo: "Integrações e site", desc: "Conectar o site, baixar o central-config.php e sincronizar." },
    { href: "/zapflow", titulo: "ZapFlow", desc: "Painel e conexão do atendimento (fica separado do escritório)." },
  ];

  const ver = versaoAtual();
  const diag: [string, boolean, string][] = [
    ["Versão da Central", true, `${ver.versao}${ver.data ? ` · gerada em ${dataBR(ver.data.slice(0, 10))}` : ""}`],
    ["Segredo da sessão (SESSION_SECRET)", Boolean(process.env.SESSION_SECRET), process.env.SESSION_SECRET ? "definido" : "usando o padrão de desenvolvimento: defina no config.env"],
    ["Login unificado (SSO_SECRET)", ssoAtivo(), ssoAtivo() ? "ligado" : "desligado: defina SSO_SECRET"],
    ["Chave da API do Portal", temChave, temChave ? (chaveDoEnv ? "vinda do .env" : "gerada aqui") : "não gerada"],
    ["Administradores ativos", Number(usuarios.adm) > 0, `${usuarios.adm ?? 0} administrador(es), ${usuarios.a ?? 0} usuário(s) ativo(s)`],
    ["Sincronização automática", c.sync_intervalo_min > 0, c.sync_intervalo_min > 0 ? `a cada ${c.sync_intervalo_min} min` : "desligada"],
    ["Backup", !situacaoBackup(db).alerta, situacaoBackup(db).alerta ?? "em dia"],
    ["Erros de integração (24h)", ultErro.length === 0, ultErro.length ? `${ultErro[0].nome ?? "—"}: ${ultErro[0].mensagem}` : "nenhum"],
  ];

  return (
    <>
      <h1>Configurações</h1>
      <p className="sub">Tudo o que ajusta a Central num lugar só. As mudanças valem na hora, para todos.</p>
      <Aviso msg={msg} />

      <div className="grid kpis" style={{ marginBottom: 20 }}>
        {atalhos.map((a) => (
          <Link key={a.href} href={a.href} className="card" style={{ color: "var(--text)", textDecoration: "none" }}>
            <strong>{a.titulo} →</strong>
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>{a.desc}</p>
          </Link>
        ))}
      </div>

      <div className="abas">
        {[["escritorio", "Escritório"], ["financeiro", "Financeiro"], ["fiscal", "Fiscal"], ["inter", "Banco Inter"], ["assinatura", "Assinatura eletrônica"], ["projecao", "Projeção"], ["sincronizacao", "Sincronização"],
          ["seguranca", "Segurança"], ["api", "API do Portal"], ["backup", "Backup"], ["diagnostico", "Diagnóstico"]].map(([id, nome]) => (
          <a key={id} href={`#${id}`}>{nome}</a>
        ))}
      </div>

      <Secao id="escritorio" titulo="Escritório" desc="Nome que aparece no menu, no login e na aba do navegador.">
        <div className="linha campos">
          <label style={{ flex: 1, minWidth: 220 }}>Nome<input form="cfg" name="nome" defaultValue={c.escritorio_nome} maxLength={60} required /></label>
          <label style={{ flex: 1, minWidth: 220 }}>Subtítulo<input form="cfg" name="subtitulo" defaultValue={c.escritorio_subtitulo} maxLength={60} /></label>
          <label>Seu WhatsApp <Ajuda texto="Para o botão “Mandar resumo para o meu WhatsApp” do Painel. Nada é enviado sozinho." />
            <input form="cfg" name="meu_whatsapp" inputMode="tel" defaultValue={c.meu_whatsapp} placeholder="27999990000" style={{ width: 160 }} /></label>
        </div>
        <h2 style={{ margin: "20px 0 8px" }}>Cor de destaque</h2>
        <div className="linha campos">
          <div className="cores" role="radiogroup" aria-label="Cor de destaque">
            {Object.entries(CORES_DESTAQUE).map(([k, v]) => (
              <label key={k}><input form="cfg" type="radio" name="cor" value={k} defaultChecked={c.cor_destaque === k} />
                <span className="dot" style={{ background: v.cor, width: 14, height: 14, margin: 0 }} />{v.nome}</label>
            ))}
          </div>
        </div>
      </Secao>

      <Secao id="financeiro" titulo="Financeiro" desc="Valores usados ao cadastrar clientes, assinaturas e despesas.">
        <div className="linha campos" style={{ alignItems: "flex-start" }}>
          <label>Dia de vencimento padrão<input form="cfg" type="number" name="dia" min={1} max={28} defaultValue={c.dia_vencimento_padrao} style={{ width: 90 }} /></label>
          <label>Imposto sobre o faturamento (%)<input form="cfg" name="aliquota" inputMode="decimal" defaultValue={String(c.aliquota_imposto).replace(".", ",")} style={{ width: 110 }} /></label>
          <label>Meta de lucro por mês (R$)<input form="cfg" name="meta_lucro" inputMode="decimal" defaultValue={c.meta_lucro_mensal || ""} placeholder="ex.: 10000" style={{ width: 130 }} /></label>
          <label>Reserva mínima (meses de despesa fixa) <Ajuda texto="Quanto deixar sempre em caixa. A Projeção desenha essa linha no gráfico e o Painel avisa quando o saldo previsto fica abaixo." />
            <input form="cfg" name="reserva_meses" inputMode="decimal" defaultValue={String(c.reserva_meses).replace(".", ",")} style={{ width: 90 }} /></label>
          <label>Retirada mensal planejada (R$) <Ajuda texto="Quanto você tira por mês (pró-labore e lucros). Entra como saída na Projeção, numa linha própria. Se ficar em branco, a Projeção usa as despesas da categoria Retirada/pró-labore. Preencha só um dos dois." />
            <input form="cfg" name="retirada" inputMode="decimal" defaultValue={c.retirada_mensal ? (c.retirada_mensal / 100).toFixed(2).replace(".", ",") : ""} placeholder="ex.: 5000" style={{ width: 130 }} /></label>
          <CampoChips name="categorias" form="cfg" rotulo="Categorias de despesa" inicial={c.categorias_despesa} />
          <fieldset style={{ flexBasis: "100%", border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontWeight: 600, marginBottom: 4 }}>Horas por mês, estimadas por regime</legend>
            <p className="muted" style={{ margin: "0 0 8px", fontSize: 13 }}>Usadas na Rentabilidade quando o cliente não tem as horas dele (aparece como “estimado”). Vazio = sem estimativa.</p>
            <div className="linha campos">
              {([["mei", "MEI", "1"], ["sn", "Simples Nacional", "4"], ["lp", "Lucro Presumido", "8"], ["lr", "Lucro Real", "12"], ["pf", "Pessoa física", "1"]] as const).map(([k, nome, ex]) => (
                <label key={k}>{nome}<input form="cfg" name={`horas_${k}`} inputMode="decimal" defaultValue={c.horas_padrao_regime[k] ? String(c.horas_padrao_regime[k]).replace(".", ",") : ""} placeholder={`ex.: ${ex}`} style={{ width: 90 }} /></label>
              ))}
            </div>
          </fieldset>
        </div>
      </Secao>

      <SecaoFiscal db={db} />

      <SecaoInter db={db} />

      <SecaoAssinatura db={db} />

      <Secao id="projecao" titulo="Cenários da projeção" desc="Como a Projeção monta os cenários Pessimista, Base e Otimista.">
        <div className="linha campos" style={{ marginBottom: 12 }}>
          <label>Base dos cenários <Ajuda texto="Histórico: crescimento, cancelamentos e inadimplência saem dos últimos 6 a 12 meses reais (precisa de 3 meses ou mais). Fixo: usa a tabela abaixo." />
            <select form="cfg" name="projecao_modo" defaultValue={c.projecao_modo}>
              <option value="historico">Histórico real</option><option value="manual">Valores fixos (tabela)</option>
            </select></label>
          <label>Variação do pessimista e do otimista (%) <Ajuda texto="No modo histórico: quanto o pessimista piora e o otimista melhora em relação ao Base. Ex.: 50% com cancelamento de 2% dá 3% no pessimista e 1% no otimista." />
            <input form="cfg" name="projecao_variacao" type="number" min={0} max={100} defaultValue={c.projecao_variacao_pct} style={{ width: 90 }} /></label>
        </div>
        <div>
          <div className="tabela"><table>
            <thead><tr><th>Cenário</th><th>Crescimento %</th><th>Cancelamentos %</th><th>Inadimplência %</th><th>Reajuste das despesas %</th></tr></thead>
            <tbody>
              {(Object.keys(nomesCen) as (keyof typeof nomesCen)[]).map((k) => (
                <tr key={k}>
                  <td><strong>{nomesCen[k]}</strong></td>
                  <td><input form="cfg" name={`${k}_crescimento`} defaultValue={c.cenarios[k].crescimento} inputMode="decimal" style={{ width: 80 }} /></td>
                  <td><input form="cfg" name={`${k}_churn`} defaultValue={c.cenarios[k].churn} inputMode="decimal" style={{ width: 80 }} /></td>
                  <td><input form="cfg" name={`${k}_inadimplencia`} defaultValue={c.cenarios[k].inadimplencia} inputMode="decimal" style={{ width: 80 }} /></td>
                  <td><input form="cfg" name={`${k}_reajuste`} defaultValue={c.cenarios[k].reajusteDespesas} inputMode="decimal" style={{ width: 80 }} /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
        <form action={restaurarCenarios} style={{ marginTop: 8 }}><BotaoConfirmar rotulo="Voltar ao padrão" classe="sec mini" perigo={false} titulo="Voltar os cenários ao padrão" confirmar="Voltar ao padrão"
          texto="Os percentuais dos três cenários voltam aos valores padrão. Os seus valores atuais são perdidos." /></form>
      </Secao>

      <Secao id="sincronizacao" titulo="Sincronização" desc="De quanto em quanto tempo a Central busca os dados do site, do Minhas Finanças e do ZapFlow. 0 desliga.">
        <div className="linha campos">
          <label>Intervalo (minutos)<input form="cfg" type="number" name="intervalo" min={0} max={1440} defaultValue={c.sync_intervalo_min} style={{ width: 110 }} /></label>
        </div>
        <div className="tabela" style={{ marginTop: 12 }}><table>
          <thead><tr><th>Sistema</th><th>Conexão</th><th>Última sincronização</th></tr></thead>
          <tbody>{sistemas.map((s) => (
            <tr key={s.slug}>
              <td>{s.nome}{s.area === "zapflow" && <span className="muted"> (ZapFlow)</span>}</td>
              <td>{s.api_url ? <Tag s="ok" /> : <span className="muted">não configurada</span>}</td>
              <td>{quando(s.ultima_sync)}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <form action={sincronizarTudoAgora} style={{ marginTop: 10 }}><button className="sec" type="submit">Sincronizar tudo agora</button></form>
      </Secao>

      <Secao id="seguranca" titulo="Segurança">
        <div className="linha campos">
          <label>Sessão expira em (horas)<input form="cfg" type="number" name="sessao" min={1} max={72} defaultValue={c.sessao_horas} style={{ width: 110 }} /></label>
          <label>Bloquear login após (tentativas erradas)<input form="cfg" type="number" name="tentativas" min={3} max={20} defaultValue={c.login_max_tentativas} style={{ width: 110 }} /></label>
        </div>
        <p className="muted" style={{ margin: "10px 0 0" }}>O bloqueio dura 15 minutos para aquele e-mail naquele computador. Para encerrar as sessões de uma pessoa, use <Link href="/usuarios">Usuários e acessos</Link>.</p>
      </Secao>

      <Secao id="api" titulo="API do Portal" desc="Chave que a área do cliente e o admin do site usam para consultar a Central (/api/v1).">
        {chaveNova && (
          <div className="aviso">Nova chave (aparece só agora, por 1 minuto): <code style={{ fontSize: 13, wordBreak: "break-all" }}>{chaveNova}</code></div>
        )}
        <p style={{ marginTop: 0 }}>Situação: {temChave ? <Tag s="ok" /> : <span className="tag warn">Sem chave</span>}{chaveDoEnv && <span className="muted"> (definida no .env; gerar aqui substitui)</span>}</p>
        <div className="acoes">
          <form action={gerarChaveApi}><button type="submit">{temChave ? "Gerar nova chave" : "Gerar chave"}</button></form>
          {temChave && !chaveDoEnv && <form action={revogarChaveApi}><BotaoConfirmar rotulo="Revogar" classe="perigo" titulo="Revogar chave da API" confirmar="Revogar"
            texto="A área do cliente e o admin do site param de consultar a Central até você gerar uma chave nova e colocá-la no site." /></form>}
        </div>
      </Secao>

      <SecaoBackup db={db} />

      <Secao id="diagnostico" titulo="Diagnóstico">
        <div className="tabela"><table><tbody>
          {diag.map(([nome, ok, det]) => (
            <tr key={nome}><td>{nome}</td><td>{ok ? <span className="tag ok">Certo</span> : <span className="tag warn">Atenção</span>}</td><td className="muted">{det}</td></tr>
          ))}
        </tbody></table></div>
        <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>Node {process.version} · padrão de sincronização: {PADRAO.sync_intervalo_min} min</p>
        <AtualizarCentral />
      </Secao>

      <form id="cfg" action={salvarConfiguracoes} data-aviso-saida="" hidden />
      <BarraSalvar form="cfg" />
    </>
  );
}
