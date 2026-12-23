import { spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fazerBackup } from "./backup.ts";
import { extrairEntrada, listarZip } from "./zip.ts";

/**
 * Atualizador de versão do pacote para Windows.
 *
 * 1. Em Configurações › Diagnóstico você envia o Atualizacao-Central-do-Escritorio.zip. A Central confere o pacote
 *    (só programa: app\, node\, o .exe e os textos; nunca dados), faz o backup criptografado (A3) e deixa a versão nova
 *    preparada em dados\atualizacao\nova\. Nada muda com a Central aberta.
 * 2. Ao abrir de novo, o iniciador (a versão em uso) guarda uma cópia do banco, troca só os arquivos do programa
 *    (o que sai vai para dados\atualizacao\anterior\) e abre a versão nova "em teste".
 * 3. A versão nova aplica as migrações e se confere (banco íntegro, migrações aplicadas, Central respondendo).
 * 4. Se algo falhar (erro, travou, não respondeu em 3 minutos), o iniciador fecha a nova, devolve os arquivos do programa
 *    e o banco de antes, e abre a versão anterior. O resultado fica em dados\atualizacao\historico.json.
 */

type DB = DatabaseSync;

export const PASTA_ATUALIZACAO = "atualizacao";
const RAIZ_ZIP = "Central do Escritorio/";
export const EXE = "Central do Escritorio.exe";
const TEXTOS = ["LEIA-ME.txt", "Redefinir-senha-admin.bat", "COMO-HOMOLOGAR.txt"];
/** Itens do programa, na ordem da troca. "node" é trocado arquivo por arquivo (o node.exe em uso não pode sair da pasta). */
const PROGRAMA = ["app", "node", EXE, ...TEXTOS];
const OBRIGATORIOS = ["app/iniciar.cjs", "app/central/server.js", "app/central/package.json", "node/node.exe", EXE];
/** Nunca entra numa atualização: dados do escritório, bancos, configuração e segredos. */
const PROIBIDO = /(^|\/)dados(\/|$)|\.(db|sqlite|czbak)(-wal|-shm)?$|(^|\/)config\.env$|(^|\/)\.chave-nfse$|(^|\/)\.secret\.key$/i;
export const PRAZO_TESTE_MS = 3 * 60_000;

/* ------------------------------ versão ------------------------------ */

export type Versao = { versao: string; data: string | null };

/** "0.10.1" > "0.9.3". Partes que não são número contam como 0. */
export function compararVersao(a: string, b: string): number {
  const pa = a.split(".").map((x) => parseInt(x, 10) || 0), pb = b.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

/** Versão em uso: package.json da Central e, no pacote, a data do versao.json gravado ao empacotar. */
export function versaoAtual(pasta = process.cwd()): Versao {
  let versao = "0.0.0", data: string | null = null;
  try { versao = String((JSON.parse(fs.readFileSync(path.join(pasta, "package.json"), "utf8")) as { version?: string }).version ?? versao); } catch { /* sem package.json */ }
  try { data = String((JSON.parse(fs.readFileSync(path.join(pasta, "versao.json"), "utf8")) as { data?: string }).data ?? "") || null; } catch { /* fora do pacote */ }
  return { versao, data };
}

/** Rodando de dentro do pacote para Windows (app\central\ com o iniciador ao lado)? Só aí dá para atualizar pela tela. */
export function noPacote(pasta = process.cwd()): boolean {
  return path.basename(pasta) === "central" && fs.existsSync(path.join(pasta, "..", "iniciar.cjs"));
}

/* ------------------------------ conferir e preparar (Central aberta) ------------------------------ */

export type Conferencia = Versao & { arquivos: number; tamanho: number };

function caminhoSeguro(rel: string): boolean {
  return rel !== "" && !rel.startsWith("/") && !/^[a-zA-Z]:/.test(rel) && !rel.split("/").some((p) => p === ".." || p === ".");
}

/** Confere o zip sem extrair: só programa, nada de dados, nada fora da pasta, arquivos obrigatórios presentes. */
export function conferirPacote(buf: Buffer): Conferencia & { entradas: ReturnType<typeof listarZip> } {
  const entradas = listarZip(buf);
  if (!entradas.length) throw new Error("O .zip está vazio.");
  let tamanho = 0;
  const nomes = new Set<string>();
  for (const e of entradas) {
    if (!e.nome.startsWith(RAIZ_ZIP)) throw new Error(`Este não é o pacote de atualização da Central (tem ${e.nome}).`);
    const rel = e.nome.slice(RAIZ_ZIP.length).replace(/\/$/, "");
    if (!rel) continue;
    if (!caminhoSeguro(rel)) throw new Error(`Caminho não permitido no pacote: ${e.nome}`);
    if (PROIBIDO.test(rel)) throw new Error(`O pacote traz dados do escritório (${rel}). Use o Atualizacao-Central-do-Escritorio.zip.`);
    const topo = rel.split("/")[0];
    if (!PROGRAMA.includes(topo)) throw new Error(`O pacote tem um item que não é do programa: ${topo}`);
    if (!e.pasta) { tamanho += e.tamanho; nomes.add(rel); }
  }
  const falta = OBRIGATORIOS.filter((o) => !nomes.has(o));
  if (falta.length) throw new Error(`Pacote incompleto: falta ${falta.join(", ")}.`);
  const pkg = entradas.find((e) => e.nome === `${RAIZ_ZIP}app/central/package.json`)!;
  const versao = String((JSON.parse(extrairEntrada(buf, pkg).toString("utf8")) as { version?: string }).version ?? "");
  if (!/^\d+\.\d+\.\d+$/.test(versao)) throw new Error("O pacote não informa a versão.");
  const vj = entradas.find((e) => e.nome === `${RAIZ_ZIP}app/central/versao.json`);
  let data: string | null = null;
  if (vj) { try { data = String((JSON.parse(extrairEntrada(buf, vj).toString("utf8")) as { data?: string }).data ?? "") || null; } catch { data = null; } }
  return { versao, data, arquivos: nomes.size, tamanho, entradas };
}

export type Preparada = { de: string; para: string; data: string | null; backup: string; preparada_em: string };

const dirAtu = (base: string) => path.join(base, PASTA_ATUALIZACAO);

/** Atualização preparada esperando a Central fechar e abrir. */
export function atualizacaoPreparada(base: string): Preparada | null {
  try { return JSON.parse(fs.readFileSync(path.join(dirAtu(base), "pronta.json"), "utf8")) as Preparada; } catch { return null; }
}

/**
 * Confere, faz o backup criptografado e extrai em dados\atualizacao\nova\. Não mexe no programa em uso.
 * Recusa versão igual ou mais antiga, e não segue sem o backup.
 */
export function prepararAtualizacao(db: DB, buf: Buffer, o: { base: string; atual: string; agora?: Date }): Preparada {
  const c = conferirPacote(buf);
  const cmp = compararVersao(c.versao, o.atual);
  if (cmp === 0) throw new Error(`A Central já está na versão ${c.versao}.`);
  if (cmp < 0) throw new Error(`O pacote é de uma versão mais antiga (${c.versao}) que a instalada (${o.atual}).`);
  const bk = fazerBackup(db, "antes-de-atualizar", o.agora ?? new Date(), o.base);
  if (!bk.ok || !bk.arquivo) throw new Error(`O backup antes de atualizar não deu certo: ${bk.erro ?? "sem arquivo"}. Nada foi mudado.`);

  const pasta = dirAtu(o.base);
  const nova = path.join(pasta, "nova");
  fs.rmSync(nova, { recursive: true, force: true });
  fs.rmSync(path.join(pasta, "pronta.json"), { force: true });
  fs.mkdirSync(nova, { recursive: true });
  for (const e of c.entradas) {
    const rel = e.nome.slice(RAIZ_ZIP.length).replace(/\/$/, "");
    if (!rel) continue;
    const destino = path.join(nova, ...rel.split("/"));
    if (!destino.startsWith(nova + path.sep)) throw new Error(`Caminho não permitido no pacote: ${e.nome}`);
    if (e.pasta) { fs.mkdirSync(destino, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, extrairEntrada(buf, e));
  }
  const p: Preparada = { de: o.atual, para: c.versao, data: c.data, backup: path.basename(bk.arquivo), preparada_em: (o.agora ?? new Date()).toISOString() };
  fs.writeFileSync(path.join(pasta, "pronta.json"), JSON.stringify(p, null, 2));
  return p;
}

export function cancelarAtualizacao(base: string): void {
  fs.rmSync(path.join(dirAtu(base), "pronta.json"), { force: true });
  fs.rmSync(path.join(dirAtu(base), "nova"), { recursive: true, force: true });
}

export type Registro = { de: string; para: string; ok: boolean; motivo?: string; em: string };

export function historicoAtualizacoes(base: string): Registro[] {
  try { return JSON.parse(fs.readFileSync(path.join(dirAtu(base), "historico.json"), "utf8")) as Registro[]; } catch { return []; }
}

function registrar(base: string, r: Registro) {
  const h = [...historicoAtualizacoes(base), r].slice(-20);
  fs.mkdirSync(dirAtu(base), { recursive: true });
  fs.writeFileSync(path.join(dirAtu(base), "historico.json"), JSON.stringify(h, null, 2));
}

/* ------------------------------ troca (iniciador, com tudo fechado) ------------------------------ */

type Troca = { de: string; para: string; itens: string[]; arquivosNode: string[]; novosNode: string[] };

const BANCOS = (base: string) => ["central.db", path.join("zapflow", "crm.sqlite")].flatMap((b) => ["", "-wal", "-shm"].map((s) => b + s))
  .filter((r) => fs.existsSync(path.join(base, r)));

function moverSeExiste(de: string, para: string) {
  if (!fs.existsSync(de)) return false;
  fs.mkdirSync(path.dirname(para), { recursive: true });
  fs.renameSync(de, para);
  return true;
}

/**
 * Copia o banco (da Central e o que ainda houver do antigo ZapFlow) para anterior\banco\ e troca os arquivos do programa pelos de nova\.
 * O que sai vai para anterior\. Se algo falhar no meio, desfaz o que já trocou e lança o erro.
 */
export function trocarPrograma(raiz: string, base: string): Troca {
  const pasta = dirAtu(base), nova = path.join(pasta, "nova"), ant = path.join(pasta, "anterior");
  const p = atualizacaoPreparada(base);
  if (!p) throw new Error("Não há atualização preparada.");
  fs.rmSync(ant, { recursive: true, force: true });
  fs.mkdirSync(path.join(ant, "banco"), { recursive: true });
  for (const r of BANCOS(base)) {
    fs.mkdirSync(path.dirname(path.join(ant, "banco", r)), { recursive: true });
    fs.copyFileSync(path.join(base, r), path.join(ant, "banco", r));
  }
  const t: Troca = { de: p.de, para: p.para, itens: [], arquivosNode: [], novosNode: [] };
  const salvar = () => fs.writeFileSync(path.join(ant, "troca.json"), JSON.stringify(t, null, 2));
  salvar();
  try {
    for (const item of PROGRAMA) {
      if (!fs.existsSync(path.join(nova, item))) continue;
      if (item === "node") {
        // arquivo por arquivo: o node.exe em uso pode ser renomeado, mas a pasta dele não
        fs.mkdirSync(path.join(raiz, "node"), { recursive: true });
        for (const f of fs.readdirSync(path.join(raiz, "node"))) {
          moverSeExiste(path.join(raiz, "node", f), path.join(ant, "node", f));
          t.arquivosNode.push(f); salvar();
        }
        t.itens.push(item); salvar();
        for (const f of fs.readdirSync(path.join(nova, "node"))) {
          moverSeExiste(path.join(nova, "node", f), path.join(raiz, "node", f));
          t.novosNode.push(f); salvar();
        }
        continue;
      }
      moverSeExiste(path.join(raiz, item), path.join(ant, item));
      t.itens.push(item); salvar();
      moverSeExiste(path.join(nova, item), path.join(raiz, item));
    }
  } catch (e) {
    desfazerArquivos(raiz, base, t);
    throw new Error(`Não consegui trocar os arquivos do programa: ${(e as Error).message}`);
  }
  fs.rmSync(path.join(pasta, "pronta.json"), { force: true });
  fs.rmSync(nova, { recursive: true, force: true });
  return t;
}

function desfazerArquivos(raiz: string, base: string, t: Troca) {
  const pasta = dirAtu(base), ant = path.join(pasta, "anterior"), fora = path.join(pasta, "descartada");
  fs.rmSync(fora, { recursive: true, force: true });
  for (const item of [...t.itens].reverse()) {
    if (item === "node") continue;
    moverSeExiste(path.join(raiz, item), path.join(fora, item));
    moverSeExiste(path.join(ant, item), path.join(raiz, item));
  }
  for (const f of t.novosNode) moverSeExiste(path.join(raiz, "node", f), path.join(fora, "node", f));
  for (const f of t.arquivosNode) moverSeExiste(path.join(ant, "node", f), path.join(raiz, "node", f));
}

/** Volta o programa e o banco de antes da troca. Registra o motivo no histórico. */
export function desfazerTroca(raiz: string, base: string, motivo: string): void {
  const pasta = dirAtu(base), ant = path.join(pasta, "anterior");
  const t = JSON.parse(fs.readFileSync(path.join(ant, "troca.json"), "utf8")) as Troca;
  desfazerArquivos(raiz, base, t);
  // banco: tira o atual (e os -wal/-shm, que estragariam a cópia) e põe a cópia de antes
  for (const b of ["central.db", path.join("zapflow", "crm.sqlite")]) {
    if (!fs.existsSync(path.join(ant, "banco", b))) continue;
    for (const s of ["", "-wal", "-shm"]) fs.rmSync(path.join(base, b + s), { force: true });
    for (const s of ["", "-wal", "-shm"]) if (fs.existsSync(path.join(ant, "banco", b + s))) fs.copyFileSync(path.join(ant, "banco", b + s), path.join(base, b + s));
  }
  registrar(base, { de: t.de, para: t.para, ok: false, motivo, em: new Date().toISOString() });
  fs.rmSync(ant, { recursive: true, force: true });
  fs.rmSync(path.join(pasta, "descartada"), { recursive: true, force: true });
}

export function concluirTroca(base: string): void {
  const ant = path.join(dirAtu(base), "anterior");
  const t = JSON.parse(fs.readFileSync(path.join(ant, "troca.json"), "utf8")) as Troca;
  registrar(base, { de: t.de, para: t.para, ok: true, em: new Date().toISOString() });
  fs.rmSync(ant, { recursive: true, force: true });
}

/* ------------------------------ teste da versão nova ------------------------------ */

/** A versão nova, em teste, avisa o iniciador anterior: deu certo ou não (com o motivo). */
export function marcarTeste(arquivo: string, ok: boolean, motivo?: string): void {
  fs.writeFileSync(arquivo, JSON.stringify({ ok, motivo: motivo ?? null }));
}

/** Confere o banco depois das migrações: íntegro e com todas as migrações aplicadas. Null = certo. */
export function conferirBanco(db: DB, migracoes: { id: string; aplicada_em: string | null }[]): string | null {
  const q = (db.prepare(`PRAGMA quick_check`).get() as Record<string, string>);
  const v = Object.values(q)[0];
  if (v !== "ok") return `banco com problema (${v})`;
  const falta = migracoes.filter((m) => !m.aplicada_em).map((m) => m.id);
  return falta.length ? `migração não aplicada: ${falta.join(", ")}` : null;
}

function matar(filho: ChildProcess) {
  if (filho.exitCode !== null || filho.signalCode !== null || !filho.pid) return;
  // no Windows, fecha também a Central que a versão nova abriu (senão a porta fica presa)
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(filho.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else { try { process.kill(-filho.pid, "SIGTERM"); } catch { filho.kill("SIGTERM"); } }
}

export type Supervisao = { estado: "nada" } | { estado: "ok"; filho: ChildProcess; de: string; para: string } | { estado: "voltou"; motivo: string; de: string; para: string };

/**
 * Chamado pelo iniciador em uso, antes de abrir o banco. Sem atualização preparada, não faz nada.
 * Com: troca, abre a versão nova (iniciarNovo recebe o arquivo onde ela marca o resultado) e espera.
 */
export async function supervisionarAtualizacao(o: {
  raiz: string; base: string; iniciarNovo: (marcador: string) => ChildProcess; prazoMs?: number; escrever?: (l: string) => void;
}): Promise<Supervisao> {
  const p = atualizacaoPreparada(o.base);
  if (!p) return { estado: "nada" };
  const escrever = o.escrever ?? (() => {});
  escrever(`Atualizando a Central: ${p.de} → ${p.para}...`);
  try {
    trocarPrograma(o.raiz, o.base);
  } catch (e) {
    const motivo = (e as Error).message;
    registrar(o.base, { de: p.de, para: p.para, ok: false, motivo, em: new Date().toISOString() });
    cancelarAtualizacao(o.base);
    fs.rmSync(path.join(dirAtu(o.base), "anterior"), { recursive: true, force: true });
    return { estado: "voltou", motivo, de: p.de, para: p.para };
  }
  const marcador = path.join(dirAtu(o.base), "anterior", "resultado.json");
  let filho: ChildProcess;
  try { filho = o.iniciarNovo(marcador); } catch (e) {
    const motivo = `a versão nova não abriu: ${(e as Error).message}`;
    desfazerTroca(o.raiz, o.base, motivo);
    return { estado: "voltou", motivo, de: p.de, para: p.para };
  }
  let saiu = false, erroFilho = "";
  filho.on("exit", (c) => { saiu = true; erroFilho = `a versão nova fechou (código ${c ?? "?"})`; });
  filho.on("error", (e) => { saiu = true; erroFilho = `a versão nova não abriu: ${e.message}`; });
  const fim = Date.now() + (o.prazoMs ?? PRAZO_TESTE_MS);
  let resultado: { ok: boolean; motivo: string | null } | null = null;
  while (!resultado) {
    try { resultado = JSON.parse(fs.readFileSync(marcador, "utf8")); } catch { /* ainda não */ }
    if (resultado) break;
    if (saiu) { resultado = { ok: false, motivo: erroFilho }; break; }
    if (Date.now() > fim) { resultado = { ok: false, motivo: "a versão nova não respondeu a tempo" }; break; }
    await new Promise((r) => setTimeout(r, 300));
  }
  if (resultado.ok && !saiu) {
    concluirTroca(o.base);
    escrever(`Atualização concluída: agora na versão ${p.para}.`);
    return { estado: "ok", filho, de: p.de, para: p.para };
  }
  const motivo = resultado.motivo || erroFilho || "a versão nova falhou";
  matar(filho);
  for (let i = 0; i < 50 && !saiu; i++) await new Promise((r) => setTimeout(r, 100));
  desfazerTroca(o.raiz, o.base, motivo);
  escrever(`A atualização não deu certo (${motivo}). Voltei para a versão ${p.de}, com o banco de antes.`);
  return { estado: "voltou", motivo, de: p.de, para: p.para };
}
