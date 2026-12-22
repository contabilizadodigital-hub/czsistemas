import type { DatabaseSync } from "node:sqlite";
import { lerConfig } from "./config.ts";
import { situacaoBackup } from "./backup.ts";
import { alertasGoverno, ORGAOS } from "./governo.ts";
import { listaDoMes } from "./documentos.ts";
import { dataBR, plural } from "./util.ts";
import { diasAte, listaVencimentos, TIPOS_VENCIMENTO } from "./vencimentos.ts";
import { guiasParaAvisar } from "./portal-cliente.ts";

type DB = DatabaseSync;

/** Item do "Meu dia". urgencia = dias até o prazo (negativo = atrasado); menor vem primeiro. */
export type ItemDia = {
  grupo: string; chave: string; href: string; nome: string; motivo: string; valor: string;
  impacto: number; urgencia: number; acao: string; tom?: "neg";
};

const prazoTexto = (dias: number) => (dias < 0 ? `atrasada há ${plural(-dias, "dia")}` : dias === 0 ? "vence hoje" : `vence em ${plural(dias, "dia")}`);

/** Obrigações em aberto atrasadas ou vencendo em até 3 dias, documentos atrasados e vencimentos em até 30 dias. */
export function itensMeuDia(db: DB, hojeISO: string): ItemDia[] {
  const itens: ItemDia[] = [];

  const tarefas = db.prepare(`
    SELECT o.id, o.prazo, c.nome AS cliente, t.sigla FROM obrigacoes o
    JOIN clientes c ON c.id = o.cliente_id JOIN obrigacoes_tipos t ON t.id = o.tipo_id
    WHERE o.status IN ('pendente','andamento') AND o.prazo <= date(?, '+3 days') ORDER BY o.prazo`).all(hojeISO) as
    { id: number; prazo: string; cliente: string; sigla: string }[];
  for (const t of tarefas) {
    const dias = diasAte(t.prazo, hojeISO);
    itens.push({ grupo: "Obrigações", chave: `o${t.id}`, href: `/obrigacoes?mes=${t.prazo.slice(0, 7)}&t=${t.id}`, nome: `${t.cliente} · ${t.sigla}`,
      motivo: prazoTexto(dias), valor: dataBR(t.prazo), impacto: 0, urgencia: dias, acao: "Abrir", tom: dias < 0 ? "neg" : undefined });
  }

  // documentos do mês: depois do dia combinado, quem ainda não mandou
  const mes = hojeISO.slice(0, 7);
  const prazoDia = lerConfig(db, "documentos_prazo_dia");
  const prazo = `${mes}-${String(Math.min(28, Math.max(1, prazoDia))).padStart(2, "0")}`;
  if (hojeISO > prazo) {
    for (const c of listaDoMes(db, mes).filter((x) => x.pendentes > 0)) {
      itens.push({ grupo: "Documentos", chave: `doc${c.cliente_id}`, href: `/documentos?mes=${mes}`, nome: c.nome,
        motivo: `${plural(c.pendentes, "documento")} faltando · prazo era ${dataBR(prazo)}${c.pedidos ? ` · já pedido ${c.pedidos}x` : ""}`,
        valor: c.pendentes === 1 ? "falta 1" : `faltam ${c.pendentes}`, impacto: 0, urgencia: diasAte(prazo, hojeISO), acao: "Pedir" });
    }
  }

  for (const v of listaVencimentos(db, hojeISO, { dias: 30 })) {
    if (v.tipo === "contrato") continue; // reajuste já aparece em "Para decidir"
    itens.push({ grupo: "Vencimentos", chave: `ven-${v.chave}`, href: v.href, nome: `${v.cliente ?? "Escritório"} · ${TIPOS_VENCIMENTO[v.tipo]}`,
      motivo: `${v.descricao} · ${v.dias < 0 ? `venceu há ${plural(-v.dias, "dia")}` : v.dias === 0 ? "vence hoje" : `vence em ${plural(v.dias, "dia")}`}`,
      valor: dataBR(v.vence_em), impacto: 0, urgencia: v.dias, acao: v.origem === "cadastro" ? "Renovar" : "Atualizar", tom: v.dias <= 7 ? "neg" : undefined });
  }
  // contrato pelo gov.br: o cliente pediu ajuda pelo link (some quando você marca como atendido ou ele devolve assinado)
  const ajudas = db.prepare(`SELECT id, nome, contrato_ajuda_em, contrato_ajuda_motivo FROM propostas
    WHERE contrato_ajuda_em IS NOT NULL AND status = 'aceita' AND contrato_status = 'pendente' AND contrato_recebido_em IS NULL
    ORDER BY contrato_ajuda_em`).all() as { id: number; nome: string; contrato_ajuda_em: string; contrato_ajuda_motivo: string | null }[];
  for (const a of ajudas) {
    itens.push({ grupo: "Propostas", chave: `ajuda${a.id}`, href: `/oportunidades/propostas?p=${a.id}`, nome: `${a.nome} · contrato`,
      motivo: `pediu ajuda para assinar${a.contrato_ajuda_motivo ? ` · ${a.contrato_ajuda_motivo}` : ""}`,
      valor: dataBR(a.contrato_ajuda_em.slice(0, 10)), impacto: 0, urgencia: diasAte(a.contrato_ajuda_em.slice(0, 10), hojeISO), acao: "Atender", tom: "neg" });
  }
  // governo: mensagens com prazo em até 7 dias e caixas postais sem conferir dentro da frequência
  const gov = alertasGoverno(db, hojeISO);
  for (const m of gov.prazos) {
    itens.push({ grupo: "Governo", chave: `gm${m.id}`, href: "/obrigacoes?aba=governo", nome: `${m.cliente} · ${ORGAOS[m.orgao]}`,
      motivo: `${m.assunto} · ${prazoTexto(m.dias!)}`, valor: dataBR(m.prazo!), impacto: 0, urgencia: m.dias!, acao: "Abrir", tom: m.dias! <= 2 ? "neg" : undefined });
  }
  for (const g of gov.porOrgao) {
    const nunca = g.lista.filter((c) => c.dias === null).length;
    itens.push({ grupo: "Governo", chave: `gc-${g.orgao}`, href: "/obrigacoes?aba=governo", nome: `Caixa postal · ${ORGAOS[g.orgao]}`,
      motivo: `${plural(g.lista.length, "cliente")} sem conferir há ${plural(g.lista[0].frequencia, "dia")} ou mais${nunca ? ` (${nunca} nunca conferido)` : ""}`,
      valor: `${plural(g.lista.length, "cliente")}`, impacto: 0, urgencia: 0, acao: "Conferir" });
  }
  // arquivos que clientes mandaram (WhatsApp/Portal) esperando conferência
  const fila = (db.prepare(`SELECT COUNT(*) AS n, MIN(recebido_em) AS desde FROM arquivos_recebidos WHERE status = 'conferir'`).get() as { n: number; desde: string | null });
  if (fila.n) {
    itens.push({ grupo: "Documentos", chave: "arquivos-recebidos", href: "/documentos?aba=arquivos", nome: "Arquivos recebidos",
      motivo: `${plural(fila.n, "arquivo")} de clientes para conferir desde ${dataBR(fila.desde!.slice(0, 10))}`, valor: `${fila.n}`, impacto: 0, urgencia: 1, acao: "Conferir" });
  }
  // guias que vencem em até 3 dias sem aviso ao cliente (C4)
  let avisos = 0;
  try { avisos = guiasParaAvisar(db, hojeISO).filter((g) => !g.aviso_em && g.telefone).length; } catch { /* antes da migração 021 */ }
  if (avisos) {
    itens.push({ grupo: "Obrigações", chave: "avisos-guias", href: "/obrigacoes?aba=guias", nome: "Avisar vencimento de guias",
      motivo: `${plural(avisos, "guia")} ${avisos === 1 ? "vence" : "vencem"} em até 3 dias e o cliente ainda não foi avisado`, valor: `${avisos}`, impacto: 0, urgencia: 2, acao: "Avisar" });
  }
  let pedidos = 0;
  try { pedidos = (db.prepare(`SELECT COUNT(*) AS n FROM pedidos_whatsapp WHERE status = 'sugerido'`).get() as { n: number }).n; } catch { /* antes da migração 022 */ }
  if (pedidos) {
    itens.push({ grupo: "WhatsApp", chave: "pedidos-whatsapp", href: "/relacionamento/pedidos", nome: "Pedidos do WhatsApp",
      motivo: `${plural(pedidos, "pedido")} com resposta sugerida para você conferir e enviar`, valor: `${pedidos}`, impacto: 0, urgencia: 1, acao: "Responder" });
  }
  // backup: mais de 2 dias sem backup, a última tentativa falhou, ou o automático está desligado
  const bk = situacaoBackup(db);
  if (bk.alerta) {
    itens.push({ grupo: "Backup", chave: "backup", href: "/configuracoes#backup", nome: "Backup da Central", motivo: bk.alerta,
      valor: "", impacto: 0, urgencia: -1, acao: "Resolver", tom: "neg" });
  }
  return itens;
}

/** Texto do resumo do Meu dia para mandar ao seu WhatsApp (você confere e clica). Só contagens, sem valores nem dados de clientes. */
export function resumoMeuDia(itens: { grupo: string }[], dataBr: string, link: string): string {
  if (!itens.length) return `Meu dia · ${dataBr}\nNada para hoje.\n${link}`;
  const cont = new Map<string, number>();
  for (const i of itens) cont.set(i.grupo, (cont.get(i.grupo) ?? 0) + 1);
  const linhas = [...cont.entries()].map(([g, n]) => `• ${g}: ${n}`);
  return [`Meu dia · ${dataBr}`, ...linhas, `Abrir: ${link}`].join("\n");
}
