import fs from "node:fs";
import path from "node:path";
import type { DB } from "../db.ts";
import { getDb } from "../db.ts";
import { aplicarLids, aplicarNomes, atualizarSituacao, contato, erroDaMidia, guardarMidia, registrarHistorico, registrarMensagem } from "./contatos.ts";
import { LIMITE_MIDIA } from "./mensagens.ts";
import type { ArquivoEnvio, Fabrica, Motor } from "./motor.ts";
import { apagarSessao, temSessao } from "./sessao.ts";

/**
 * Conexão do WhatsApp próprio: uma só por servidor (fica no globalThis). Começa no clique (QR Code). Depois de conectada,
 * religa sozinha quando a internet cai ou a Central abre: isso só serve para RECEBER. Enviar é sempre no clique.
 */
export type Status = "desligado" | "conectando" | "qr" | "conectado";
type Estado = { status: Status; qr: string | null; erro: string | null; motor: Motor | null; vez: number; tentativas: number; timer: NodeJS.Timeout | null; fabrica: Fabrica | null };

const g = globalThis as unknown as { __centralWhats?: Estado };
const e = (): Estado => (g.__centralWhats ??= { status: "desligado", qr: null, erro: null, motor: null, vez: 0, tentativas: 0, timer: null, fabrica: null });

const RESTART = 515, SAIU = 401, RECUSADO = 403, TROCADO = 440;

export type Conexao = { status: Status; erro: string | null; ligada: boolean; numero: string | null; nome: string | null; conectado_em: string | null; simulado: boolean };
export function situacaoWhatsApp(db: DB): Conexao {
  const r = db.prepare(`SELECT ligada, numero, nome, conectado_em FROM wa_conexao WHERE id = 1`).get() as { ligada: number; numero: string | null; nome: string | null; conectado_em: string | null } | undefined;
  return { status: e().status, erro: e().erro, ligada: Boolean(r?.ligada), numero: r?.numero ?? null, nome: r?.nome ?? null, conectado_em: r?.conectado_em ?? null, simulado: simulado() };
}
/** Código do QR (texto), só enquanto espera a leitura. Quem lê conecta o aparelho: só para quem pode mexer em integrações. */
export const codigoQr = () => (e().status === "qr" ? e().qr : null);

const simulado = () => process.env.WHATSAPP_SIMULADO === "1";
async function fabricaPadrao(): Promise<Fabrica> {
  return simulado() ? (await import("./simulado.ts")).motorSimulado : (await import("./baileys.ts")).motorBaileys;
}

export async function conectarWhatsApp(db: DB, fabrica?: Fabrica): Promise<void> {
  const s = e();
  if (s.status !== "desligado") return;
  if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  if (fabrica) s.fabrica = fabrica;
  const vez = ++s.vez;                    // eventos de uma ligação antiga são ignorados
  const atual = () => s.vez === vez;
  s.status = "conectando"; s.qr = null; s.erro = null;
  try {
    const f = s.fabrica ?? await fabricaPadrao();
    const motor = await f(db, {
      qr: (codigo) => { if (atual()) { s.status = "qr"; s.qr = codigo; } },
      aberto: (numero, nome) => {
        if (!atual()) return;
        Object.assign(s, { status: "conectado", qr: null, erro: null, tentativas: 0 });
        db.prepare(`INSERT INTO wa_conexao (id, ligada, numero, nome, conectado_em) VALUES (1, 1, ?, ?, datetime('now'))
          ON CONFLICT (id) DO UPDATE SET ligada = 1, numero = excluded.numero, nome = excluded.nome, conectado_em = excluded.conectado_em`).run(numero, nome);
      },
      fechado: (codigo) => { if (atual()) caiu(db, codigo); },
      // cada evento confere se a ligação ainda é a atual: uma antiga nunca mexe em nada
      historico: (ms) => { if (atual()) guardarHistorico(db, ms); },
      lids: (pares) => { if (atual()) try { aplicarLids(db, pares); } catch (err) { console.error("[whatsapp] números ocultos:", (err as Error).message); } },
      nomes: (l) => { if (atual()) try { aplicarNomes(db, l); } catch { /* só o nome */ } },
      mensagem: async (m, baixar) => {
        if (!atual()) return;
        try {
          const id = registrarMensagem(db, m);
          if (!id || !m.midia) return;
          if (m.midia.tamanho > LIMITE_MIDIA) { erroDaMidia(db, id, "Maior que 5 MB: abra no celular."); return; }
          try { guardarMidia(db, id, await baixar()); } catch { erroDaMidia(db, id, "Não deu para baixar: abra no celular."); }
        } catch (err) { console.error("[whatsapp] não consegui guardar uma mensagem:", (err as Error).message); }
      },
      situacao: (waId, sit) => { if (atual()) try { atualizarSituacao(db, waId, sit); } catch { /* só a marca de entrega */ } },
    });
    if (atual()) s.motor = motor; else motor.fechar(); // desligaram enquanto conectava
  } catch (err) {
    if (!atual()) return;
    console.error("[whatsapp] erro ao conectar:", (err as Error).message);
    caiu(db, null);
  }
}

/** Em lotes, soltando o servidor entre eles: o histórico pode ter milhares de mensagens. */
function guardarHistorico(db: DB, ms: Parameters<typeof registrarHistorico>[1], de = 0) {
  if (de >= ms.length) return;
  try { registrarHistorico(db, ms.slice(de, de + 200)); } catch (err) { console.error("[whatsapp] histórico:", (err as Error).message); }
  setImmediate(() => { try { guardarHistorico(db, ms, de + 200); } catch { /* banco fechado */ } });
}

/** Fecha a ligação que existir (aberta, conectando ou esperando para tentar de novo). Os eventos dela passam a ser ignorados. */
function encerrarLigacao() {
  const s = e(), motor = s.motor;
  if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  s.vez++;
  Object.assign(s, { status: "desligado", qr: null, motor: null });
  try { motor?.fechar(); } catch { /* já fechou */ }
}

/** Clique em "Gerar QR Code": encerra qualquer ligação pendente e começa do zero. Nunca ficam duas vivas. */
export async function gerarQr(db: DB, fabrica?: Fabrica) {
  if (e().status === "conectado") return;
  encerrarLigacao();
  e().tentativas = 0;
  if (!situacaoWhatsApp(db).ligada) apagarSessao(db);
  await conectarWhatsApp(db, fabrica);
}

function caiu(db: DB, codigo: number | null) {
  const s = e(), ligada = situacaoWhatsApp(db).ligada, eraQr = s.status === "qr";
  encerrarLigacao();
  const desligar = (erro: string, apagar: boolean) => {
    s.erro = erro; s.tentativas = 0;
    db.prepare(`UPDATE wa_conexao SET ligada = 0 WHERE id = 1`).run();
    if (apagar) apagarSessao(db);
  };
  if (codigo === SAIU) return desligar("O aparelho foi desconectado no celular. Gere outro QR Code.", true);
  if (codigo === RECUSADO) return desligar("O WhatsApp recusou este número. Ele pode ter sido bloqueado: confira no celular.", true);
  if (codigo === TROCADO) return desligar("Esta conexão foi aberta em outro lugar. Conecte de novo se quiser usar aqui.", false);
  // logo depois de ler o QR o WhatsApp sempre pede para reabrir a ligação: é normal
  if (codigo === RESTART) return religarEm(db, 500);
  if (!ligada) {
    s.erro = eraQr ? "O QR Code venceu. Gere outro." : "Não consegui falar com o WhatsApp. Confira a internet e tente de novo.";
    apagarSessao(db);
    return;
  }
  s.erro = "Sem ligação com o WhatsApp. Tentando de novo.";
  s.tentativas++;
  religarEm(db, Math.min(60_000, 1000 * 2 ** Math.min(s.tentativas, 6)));
}

function religarEm(db: DB, ms: number) {
  const s = e();
  if (s.timer) clearTimeout(s.timer);
  s.timer = setTimeout(() => { s.timer = null; void conectarWhatsApp(db); }, ms);
  s.timer.unref?.();
}

/** A Central fechou no meio de um envio: não dá para saber se saiu. Marca para a pessoa conferir antes de repetir. */
export const fecharEnviosInterrompidos = (db: DB) =>
  Number(db.prepare(`UPDATE wa_mensagens SET situacao = 'falhou', erro = 'A Central fechou durante o envio. Confira no celular antes de mandar de novo.' WHERE situacao = 'enviando'`).run().changes);

/** Ao abrir a Central: religa sozinho, sem outro QR Code, só se você já tinha conectado. */
export function religarWhatsApp() {
  try {
    // versão nova ainda em teste (o iniciador pode voltar à anterior): só liga depois de aprovada
    const teste = process.env.ESCRITORIO_ATUALIZACAO_TESTE;
    if (teste && fs.existsSync(path.dirname(teste))) { setTimeout(religarWhatsApp, 1000).unref?.(); return; }
    const db = getDb();
    if (!e().motor) fecharEnviosInterrompidos(db);
    if (situacaoWhatsApp(db).ligada && (temSessao(db) || simulado())) void conectarWhatsApp(db);
  } catch (err) { console.error("[whatsapp] não religou:", (err as Error).message); }
}

/** Desconecta o aparelho e apaga a sessão. As conversas ficam. */
export async function desconectarWhatsApp(db: DB) {
  const s = e(), motor = s.motor;
  if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  s.vez++;
  Object.assign(s, { status: "desligado", qr: null, erro: null, motor: null, tentativas: 0 });
  if (motor) {
    await Promise.race([motor.sair().catch(() => {}), new Promise((r) => setTimeout(r, 5000).unref?.())]);
    try { motor.fechar(); } catch { /* já fechou */ }
  }
  db.prepare(`UPDATE wa_conexao SET ligada = 0 WHERE id = 1`).run();
  apagarSessao(db);
}

/* ------------------------------ envio (sempre no clique) ------------------------------ */

export type ResultadoWa = { ok: true; id: number } | { ok: false; erro: string; /** nada saiu porque o WhatsApp está desligado */ desconectado?: boolean };
export const MAX_TEXTO = 4096, MAX_LEGENDA = 1024;

/**
 * Envia UMA mensagem que a pessoa conferiu. `chave` vem do clique: o mesmo clique repetido não manda duas vezes.
 * A mensagem entra na conversa antes de sair e guarda se deu certo.
 */
export async function enviarWhatsApp(db: DB, p: { contatoId: number; texto: string; chave: string; arquivo?: ArquivoEnvio | null; por: string }): Promise<ResultadoWa> {
  const texto = p.texto.trim(), arq = p.arquivo ?? null, limite = arq ? MAX_LEGENDA : MAX_TEXTO;
  if (!texto && !arq) return { ok: false, erro: "Escreva a mensagem." };
  if (texto.length > limite) return { ok: false, erro: `Mensagem longa demais${arq ? " para ir junto com o arquivo" : ""} (máximo de ${limite} caracteres).` };
  if (arq && arq.conteudo.length > LIMITE_MIDIA) return { ok: false, erro: "Arquivo grande demais (máximo de 5 MB)." };
  if (!p.chave) return { ok: false, erro: "Envio sem identificação. Atualize a página." };
  const c = contato(db, p.contatoId);
  if (!c) return { ok: false, erro: "Conversa não encontrada." };
  const ja = db.prepare(`SELECT id, situacao, erro FROM wa_mensagens WHERE chave = ?`).get(p.chave) as { id: number; situacao: string; erro: string | null } | undefined;
  if (ja) return ja.situacao === "falhou" ? { ok: false, erro: ja.erro ?? "Não foi enviada." } : { ok: true, id: ja.id };
  const { motor, status } = e();
  if (!motor || status !== "conectado") return { ok: false, erro: "O WhatsApp não está conectado. Nada foi enviado.", desconectado: true };

  const waId = motor.novoId(), agora = new Date().toISOString();
  const id = Number(db.prepare(`INSERT INTO wa_mensagens (contato_id, wa_id, chave, de, tipo, texto, arquivo_nome, mime, tamanho, conteudo, situacao, por, em)
    VALUES (?, ?, ?, 'escritorio', ?, ?, ?, ?, ?, ?, 'enviando', ?, ?)`).run(c.id, waId, p.chave, arq ? (/^image\/(jpeg|png)$/.test(arq.mime) ? "imagem" : "arquivo") : "texto", texto,
    arq?.nome ?? null, arq?.mime ?? null, arq?.conteudo.length ?? null, arq?.conteudo ?? null, p.por, agora).lastInsertRowid);
  const falhou = (erro: string): ResultadoWa => {
    db.prepare(`UPDATE wa_mensagens SET situacao = 'falhou', erro = ? WHERE id = ?`).run(erro.slice(0, 200), id);
    return { ok: false, erro };
  };
  try {
    let jid = c.jid;
    if (!jid) {
      jid = await motor.endereco(c.telefone ?? "");
      if (!jid) return falhou("Este número não tem WhatsApp.");
      db.prepare(`UPDATE wa_contatos SET jid = ? WHERE id = ?`).run(jid, c.id);
    }
    await motor.enviar(jid, { id: waId, texto, arquivo: arq });
  } catch (err) {
    console.error("[whatsapp] envio falhou:", (err as Error).message);
    return falhou("A ligação com o WhatsApp falhou no envio. Confira no celular antes de mandar de novo.");
  }
  atualizarSituacao(db, waId, "enviada");
  db.prepare(`UPDATE wa_contatos SET espera_desde = NULL, nao_lidas = 0, ultima_em = ?, etapa = CASE WHEN etapa = 'novo' THEN 'conversa' ELSE etapa END WHERE id = ?`).run(agora, c.id);
  return { ok: true, id };
}

/** Muda quando algo novo aparece na tela (mensagem, entrega, conexão): a tela pergunta e só recarrega se mudou. */
export function versaoDaTela(db: DB): string {
  const m = db.prepare(`SELECT group_concat(id || situacao || (conteudo IS NOT NULL) || COALESCE(erro, '')) AS v FROM (SELECT id, situacao, conteudo, erro FROM wa_mensagens ORDER BY id DESC LIMIT 30)`).get() as { v: string | null };
  const c = db.prepare(`SELECT COUNT(*) || '-' || COALESCE(SUM(nao_lidas), 0) || '-' || COUNT(espera_desde) AS v FROM wa_contatos`).get() as { v: string };
  return `${e().status}|${c.v}|${m.v ?? ""}`;
}
