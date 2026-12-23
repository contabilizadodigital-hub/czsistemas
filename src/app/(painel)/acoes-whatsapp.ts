"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { confirmarArquivos, receberArquivo, TIPOS_ARQUIVO } from "@/lib/arquivos-recebidos";
import { getDb } from "@/lib/db";
import { auditar, pode } from "@/lib/usuarios";
import { hoje, mesAtual, paraCentavos } from "@/lib/util";
import { desconectarWhatsApp, enviarWhatsApp, gerarQr, type ResultadoWa } from "@/lib/whatsapp/conexao";
import { cadastrarCliente, contato, ignorar, indiceClientes, ligarAoCliente, marcarLida, mudarEtapa, novaConversa, salvarContato, semResposta, virarNovoContato, voltarIgnorado } from "@/lib/whatsapp/contatos";
import { marcarImportacaoVista } from "@/lib/whatsapp/importar-zapflow";
import { anexoDoPreparo, preparoConfere, registrarPreparo, type Preparo } from "@/lib/whatsapp/painel";

/** WhatsApp próprio: tudo no clique. Quem só consulta não envia nem altera. */

const txt = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);
const id = (f: FormData) => Number(txt(f, "id")) || 0;
const quem = () => exigirPermissao("obrigacoes.editar");

function voltar(caminho: string, msg?: string): never {
  revalidatePath("/", "layout");
  redirect(msg ? `${caminho}${caminho.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}` : caminho);
}
const conversa = (n: number, f?: FormData) => `/whatsapp?${f && txt(f, "filtro") ? `f=${encodeURIComponent(txt(f, "filtro", 12))}&` : ""}c=${n}`;

/* ---------------- conexão ---------------- */

export async function gerarQrAcao(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  if (txt(f, "ciente") !== "sim") voltar("/whatsapp/conexao", "Erro: marque que entendeu o risco de bloqueio.");
  auditar(db, "whatsapp", { usuarioId: u.id, email: u.email, detalhe: "ciente do risco de bloqueio; pediu o QR Code" });
  await gerarQr(db);
  voltar("/whatsapp/conexao");
}
export async function desconectarAcao() {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  await desconectarWhatsApp(db);
  auditar(db, "whatsapp", { usuarioId: u.id, email: u.email, detalhe: "desconectou" });
  voltar("/whatsapp/conexao", "WhatsApp desconectado. As conversas continuam aqui.");
}
export async function importacaoVistaAcao() {
  await exigirPermissao("integracoes");
  marcarImportacaoVista(getDb());
  voltar("/whatsapp/conexao");
}
export async function voltarIgnoradoAcao(f: FormData) {
  await quem();
  voltarIgnorado(getDb(), id(f));
  voltar("/whatsapp/conexao", "O número voltou para as conversas.");
}

/* ---------------- conversa ---------------- */

/** Uma chamada = uma mensagem, com o texto que a pessoa conferiu. O registro da cobrança/pedido/guia só acontece se saiu. */
export async function enviarAcao(f: FormData): Promise<ResultadoWa> {
  const u = await quem();
  const db = getDb();
  const c = contato(db, id(f));
  if (!c) return { ok: false, erro: "Conversa não encontrada." };
  let preparo: Preparo | null = null, arquivo: { nome: string; mime: string; conteudo: Buffer } | null = null;
  try {
    if (txt(f, "preparo")) {
      preparo = JSON.parse(txt(f, "preparo", 2000)) as Preparo;
      if (!["cobrar", "pedir", "guia", "avisar", "proposta"].includes(preparo.tipo) || !preparoConfere(db, preparo, indiceClientes(db).doContato(c)?.id ?? null, c.id)) return { ok: false, erro: "O texto preparado não é deste cliente. Prepare de novo." };
      if (preparo.tipo === "cobrar" && !pode(u, "financeiro.editar")) return { ok: false, erro: "Sem permissão para cobrar." };
      if (txt(f, "anexo") === "sim") arquivo = anexoDoPreparo(db, preparo);
    }
    const a = f.get("arquivo");
    if (!arquivo && a instanceof File && a.size) {
      if (a.size > 5 * 1024 * 1024) return { ok: false, erro: "Arquivo grande demais (máximo de 5 MB)." };
      arquivo = { nome: a.name.slice(0, 120), mime: (a.type || "application/octet-stream").split(";")[0], conteudo: Buffer.from(await a.arrayBuffer()) };
    }
  } catch (e) { return { ok: false, erro: (e as Error).message }; }
  const chave = txt(f, "chave", 80);
  const repetida = Boolean(chave && db.prepare(`SELECT 1 FROM wa_mensagens WHERE chave = ?`).get(chave));
  const r = await enviarWhatsApp(db, { contatoId: c.id, texto: String(f.get("texto") ?? ""), chave, arquivo, por: u.nome });
  if (r.ok && !repetida) {
    if (preparo) try { registrarPreparo(db, preparo, u, hoje()); } catch (e) { console.error("[whatsapp] registro:", (e as Error).message); }
    auditar(db, "mensagem_whatsapp", { usuarioId: u.id, email: u.email, detalhe: `contato ${c.id}${preparo ? ` · ${preparo.tipo}` : ""}${arquivo ? ` · ${arquivo.nome}` : ""}` });
  }
  revalidatePath("/", "layout");
  return r;
}

/** A pessoa abriu a conversa: zera o contador da Central (nada é avisado ao contato). Devolve se mudou. */
export async function lidaAcao(contatoId: number): Promise<boolean> {
  await quem();
  return marcarLida(getDb(), Number(contatoId));
}
export async function semRespostaAcao(f: FormData) {
  await quem();
  semResposta(getDb(), id(f));
  voltar(conversa(id(f), f));
}
export async function novaConversaAcao(f: FormData) {
  await quem();
  const db = getDb();
  const cli = Number(txt(f, "cliente")) || null;
  let n = 0;
  try {
    const tel = txt(f, "telefone", 30) || (cli ? (db.prepare(`SELECT telefone FROM clientes WHERE id = ?`).get(cli) as { telefone: string | null } | undefined)?.telefone ?? "" : "");
    if (!tel) throw new Error(cli ? "este cliente está sem telefone no cadastro. Digite o número." : "escolha o cliente ou digite o telefone.");
    n = novaConversa(db, { telefone: tel, nome: txt(f, "nome", 80) || null, clienteId: cli });
  } catch (e) { voltar("/whatsapp", `Erro: ${(e as Error).message}`); }
  voltar(`/whatsapp?f=todas&c=${n}`);
}

/* ---------------- quem é ---------------- */

export async function ligarClienteAcao(f: FormData) {
  await quem();
  try { ligarAoCliente(getDb(), id(f), Number(txt(f, "cliente"))); } catch (e) { voltar(conversa(id(f)), `Erro: ${(e as Error).message}`); }
  voltar(conversa(id(f), f), "Número ligado ao cliente.");
}
export async function novoContatoAcao(f: FormData) {
  await quem();
  virarNovoContato(getDb(), id(f));
  voltar(conversa(id(f), f));
}
export async function ignorarAcao(f: FormData) {
  await quem();
  ignorar(getDb(), id(f));
  voltar("/whatsapp", "Número ignorado. Dá para voltar atrás em Conexão.");
}
export async function salvarContatoAcao(f: FormData) {
  await quem();
  try { salvarContato(getDb(), id(f), { nome: txt(f, "nome"), origem: txt(f, "origem"), interesse: txt(f, "interesse"), etapa: txt(f, "etapa"), anotacoes: txt(f, "anotacoes", 2000), valor_centavos: paraCentavos(txt(f, "valor", 20)) }); }
  catch (e) { voltar(conversa(id(f), f), `Erro: ${(e as Error).message}`); }
  voltar(conversa(id(f), f), "Contato salvo.");
}
export async function etapaAcao(f: FormData) {
  await quem();
  try { mudarEtapa(getDb(), id(f), txt(f, "etapa")); } catch (e) { voltar("/whatsapp/vendas", `Erro: ${(e as Error).message}`); }
  voltar("/whatsapp/vendas");
}
export async function cadastrarClienteAcao(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  let r: ReturnType<typeof cadastrarCliente>;
  try { r = cadastrarCliente(db, id(f), { nome: txt(f, "nome", 120), documento: txt(f, "documento", 20) }); }
  catch (e) { voltar(conversa(id(f), f), `Erro: ${(e as Error).message}`); }
  auditar(db, "cliente", { usuarioId: u.id, email: u.email, detalhe: `${r.novo ? "criado" : "ligado"} pelo WhatsApp #${r.clienteId}` });
  voltar(conversa(id(f), f), r.novo ? "Cliente cadastrado. Complete a ficha quando puder." : "Este CPF/CNPJ já era cliente: o número foi ligado a ele.");
}

/** "Guardar na ficha": o arquivo da conversa vai para os documentos do cliente, no mesmo caminho de Arquivos recebidos. */
export async function guardarAcao(f: FormData) {
  const u = await quem();
  const db = getDb();
  const m = db.prepare(`SELECT id, contato_id, arquivo_nome, mime, conteudo, texto, em, arquivo_id FROM wa_mensagens WHERE id = ? AND de = 'contato' AND conteudo IS NOT NULL`).get(Number(txt(f, "mensagem"))) as
    { id: number; contato_id: number; arquivo_nome: string; mime: string; conteudo: Uint8Array; texto: string; em: string; arquivo_id: number | null } | undefined;
  if (!m || m.arquivo_id) voltar(m ? conversa(m.contato_id, f) : "/whatsapp", m ? "Este arquivo já foi guardado." : "Erro: arquivo não encontrado.");
  const c = contato(db, m.contato_id)!, cli = indiceClientes(db).doContato(c), tipo = txt(f, "tipo", 12);
  const falha = (e: string): never => voltar(conversa(m.contato_id, f), `Erro: ${e}`);
  if (!cli) return falha("ligue o número a um cliente antes de guardar.");
  if (!(tipo in TIPOS_ARQUIVO)) return falha("escolha o tipo do documento.");
  // origem 'zapflow' = "WhatsApp" na tela de Arquivos recebidos
  const r = receberArquivo(db, { origem: "zapflow", externo_id: `wa:${m.id}`, nome: m.arquivo_nome, mime: m.mime, conteudo: Buffer.from(m.conteudo), telefone: c.telefone, legenda: m.texto || null, recebido_em: m.em }, mesAtual());
  if (!r.ok || !r.id) return falha(r.motivo ?? "não deu para guardar.");
  const conf = await confirmarArquivos(db, [{ id: r.id, cliente_id: cli.id, tipo, item_id: Number(txt(f, "item")) || null }], u.nome, hoje());
  if (conf.problemas.length) return falha(conf.problemas[0]);
  if (!conf.feitos) return falha("este arquivo já tinha sido guardado antes.");
  // fica uma cópia só: a conversa passa a abrir o arquivo guardado
  db.prepare(`UPDATE wa_mensagens SET arquivo_id = ?, conteudo = NULL WHERE id = ?`).run(r.id, m.id);
  auditar(db, "arquivo_recebido", { usuarioId: u.id, email: u.email, detalhe: `WhatsApp · cliente ${cli.id} · ${tipo}` });
  voltar(conversa(m.contato_id, f), tipo === "guia" ? "Guardado. A guia está em Obrigações, Guias, para conferir." : "Guardado na ficha do cliente.");
}
