import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { lerConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { buscarFechados, sistemaZapflow, type LeadFechado } from "@/lib/fechados";
import { REGIMES_OBRIG } from "@/lib/obrigacoes";
import { propostasPorLead } from "@/lib/propostas";
import { pode } from "@/lib/usuarios";
import { brl, dataBR, hoje, plural } from "@/lib/util";
import { BotaoJanela, MenuMais } from "@/components/acoes";
import { Aviso } from "@/components/ui";
import { cadastrarLeadFechado, ignorarLeadFechado, mostrarIgnorados } from "../../acoes";
import { CampoDocumento } from "@/components/cadastro";
import { formatarDocumento } from "@/lib/formatos";

const doc = (d: string | null) => (d ? formatarDocumento(d) : "");

/**
 * Leads que estão na etapa "Fechado" do funil do ZapFlow. Nada é cadastrado sozinho:
 * você confere os dados, escolhe o plano e o valor e clica em "Cadastrar cliente e assinatura".
 */
export default async function Fechados({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "financeiro.editar");
  const { msg } = await searchParams;
  const db = getDb();
  const conectado = !!sistemaZapflow(db);
  let leads: LeadFechado[] = [];
  let ocultos = 0;
  let erro: string | null = null;
  if (conectado) {
    try { ({ leads, ocultos } = await buscarFechados(db)); } catch (e) { erro = (e as Error).message; }
  }
  const sistemas = db.prepare(`SELECT id, nome, slug FROM sistemas WHERE area = 'escritorio' ORDER BY (slug = 'contabil') DESC, id`).all() as { id: number; nome: string; slug: string }[];
  const propLead = propostasPorLead(db);
  const dia = lerConfig(db, "dia_vencimento_padrao");

  return (
    <>
      <p className="sub">Quem fechou no ZapFlow e ainda não é cliente aqui. Cadastrar cria o cliente e a assinatura. Nada é enviado.</p>
      <Aviso msg={msg} />

      {!conectado && (
        <div className="card">
          <p style={{ marginTop: 0 }}>O ZapFlow ainda não está conectado à Central.</p>
          <p className="muted" style={{ marginBottom: 0 }}>Em <Link href="/integracoes">Integrações → ZapFlow</Link>, informe a URL da API e o token.</p>
        </div>
      )}
      {erro && <div className="aviso erro">Não foi possível buscar no ZapFlow: {erro}</div>}

      {conectado && !erro && leads.length === 0 && (
        <div className="card"><p className="muted" style={{ margin: 0 }}>
          Nenhum lead fechado esperando cadastro. Quando você mover um lead para “Fechado” no funil do ZapFlow, ele aparece aqui.
        </p></div>
      )}

      <div className="grid" style={{ gap: 12 }}>
        {leads.map((l) => (
          <div key={l.id} className="card">
            <div className="barra" style={{ margin: 0 }}>
              <div>
                <h2 style={{ marginBottom: 2 }}>{l.nome}</h2>
                <p className="muted" style={{ margin: 0 }}>
                  {[doc(l.documento), l.telefone, l.email, l.cidade].filter(Boolean).join(" · ") || "sem dados de contato"}
                  {l.fechado_em ? ` · fechado em ${dataBR(l.fechado_em)}` : ""}
                  {l.proposta ? ` · proposta: ${l.proposta}` : ""}{l.valor_centavos ? ` (${brl(l.valor_centavos)})` : ""}
                </p>
                {l.observacao && <p className="muted" style={{ margin: "4px 0 0" }}>{l.observacao}</p>}
                {l.existente && (
                  <p style={{ margin: "6px 0 0" }}>
                    Já existe um cliente com este CPF/CNPJ: <Link href={`/clientes?id=${l.existente.id}`}>{l.existente.nome}</Link>. A assinatura será adicionada a ele.
                  </p>
                )}
              </div>
              {editar && (
                <div className="acoes">
                {propLead.get(l.id) ? (
                  <Link className="btn mini sec" href={`/oportunidades/propostas?p=${propLead.get(l.id)!.id}`}>Proposta: {propLead.get(l.id)!.etapa}</Link>
                ) : (
                  <Link className="btn mini sec" title="Manda a proposta com aceite e contrato; o cliente é criado no fim, sem redigitar"
                    href={`/oportunidades/propostas?${new URLSearchParams({ lead: l.id, nome: l.nome, documento: l.documento ?? "", telefone: l.telefone ?? "", email: l.email ?? "",
                      plano: l.proposta ?? "", valor: l.valor_centavos ? (l.valor_centavos / 100).toFixed(2).replace(".", ",") : "" }).toString()}#nova`}>Fazer proposta</Link>
                )}
                <BotaoJanela rotulo="Cadastrar" classe="mini" titulo={`Cadastrar ${l.nome}`} largura={860}>
              <form action={cadastrarLeadFechado} >
               <div className="linha campos">
                <input type="hidden" name="contato_id" value={l.id} />
                <label>Nome<input name="nome" defaultValue={l.existente?.nome ?? l.nome} required size={24} /></label>
                <CampoDocumento defaultValue={l.documento} size={16} />
                <label>Telefone<input name="telefone" defaultValue={l.telefone ?? ""} size={14} /></label>
                <label>E-mail<input name="email" type="email" defaultValue={l.email ?? ""} size={20} /></label>
                <label>Regime<select name="regime" defaultValue="">
                  <option value="">—</option>{Object.entries(REGIMES_OBRIG).map(([k, r]) => <option key={k} value={k}>{r}</option>)}
                </select></label>
                <label>Sistema<select name="sistema_id">{sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome.split(" (")[0]}</option>)}</select></label>
                <label>Plano<input name="plano" defaultValue={l.proposta ?? "Honorários contábeis"} size={20} /></label>
                <label>Valor (R$)<input name="valor" inputMode="decimal" required size={9} defaultValue={l.valor_centavos ? (l.valor_centavos / 100).toFixed(2).replace(".", ",") : ""} placeholder="0,00" /></label>
                <label>Ciclo<select name="ciclo" defaultValue="mensal"><option value="mensal">Mensal</option><option value="trimestral">Trimestral</option><option value="anual">Anual</option></select></label>
                <label>Vencimento (dia)<input name="dia_vencimento" type="number" min={1} max={28} defaultValue={dia} style={{ width: 64 }} /></label>
                <label>Início<input name="inicio" type="date" defaultValue={hoje()} /></label>
                <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <input type="checkbox" name="marcar_obrigacoes" value="1" /> Marcar as obrigações do regime
                </label>
               </div>
                <div className="acoes janela-pe"><button type="submit">Cadastrar cliente e assinatura</button></div>
              </form>
                </BotaoJanela>
                <MenuMais><form action={ignorarLeadFechado}>
                  <input type="hidden" name="contato_id" value={l.id} />
                  <button className="mini sec" type="submit" title="Some desta lista (não muda nada no ZapFlow)">Não cadastrar</button>
                </form></MenuMais>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {editar && ocultos > 0 && (
        <form action={mostrarIgnorados} style={{ marginTop: 16 }}>
          <span className="muted">{plural(ocultos, "lead fechado")} já cadastrados ou marcados como “não cadastrar”. </span>
          <button className="mini sec" type="submit">Mostrar de novo os que marquei “não cadastrar”</button>
        </form>
      )}
    </>
  );
}
