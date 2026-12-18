import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { abrirBanco } from "../src/lib/db.ts";
import {
  atualizacaoPreparada, cancelarAtualizacao, compararVersao, conferirBanco, conferirPacote, historicoAtualizacoes, noPacote,
  prepararAtualizacao, supervisionarAtualizacao, versaoAtual,
} from "../src/lib/atualizacao.ts";
import { gravarConfigBackup, listarBackups } from "../src/lib/backup.ts";
import { listarMigracoes } from "../src/lib/migracoes.ts";
import { extrairEntrada, listarZip } from "../src/lib/zip.ts";

process.env.NFSE_CHAVE = "ab".repeat(32);

/** Zip simples (o mesmo formato do zip -r): deflate ou stored, com CRC. */
function fazerZip(arqs: Record<string, string | Buffer>, o: { metodo?: 0 | 8; estragarCrc?: string } = {}): Buffer {
  const locais: Buffer[] = [], centrais: Buffer[] = [];
  let off = 0;
  for (const [nome, conteudo] of Object.entries(arqs)) {
    const dados = Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo);
    const metodo = o.metodo ?? 8;
    const comp = metodo === 8 ? zlib.deflateRawSync(dados) : dados;
    let crc = zlib.crc32(dados) >>> 0;
    if (o.estragarCrc === nome) crc = (crc + 1) >>> 0;
    const n = Buffer.from(nome);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x800, 6); l.writeUInt16LE(metodo, 8);
    l.writeUInt32LE(crc, 14); l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(dados.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8);
    c.writeUInt16LE(metodo, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(dados.length, 24);
    c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    locais.push(l, n, comp); centrais.push(c, n);
    off += 30 + n.length + comp.length;
  }
  const dir = Buffer.concat(centrais);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(centrais.length / 2, 8); e.writeUInt16LE(centrais.length / 2, 10);
  e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locais, dir, e]);
}

const R = "Central do Escritorio/";
const pacote = (versao: string, extra: Record<string, string> = {}) => ({
  [`${R}app/iniciar.cjs`]: `// iniciador ${versao}`,
  [`${R}app/central/server.js`]: `// central ${versao}`,
  [`${R}app/central/package.json`]: JSON.stringify({ name: "central", version: versao }),
  [`${R}app/central/versao.json`]: JSON.stringify({ versao, data: "2026-12-18T10:00:00Z" }),
  [`${R}node/node.exe`]: `node novo ${versao}`,
  [`${R}node/LICENSE`]: "licença",
  [`${R}Central do Escritorio.exe`]: `exe ${versao}`,
  [`${R}LEIA-ME.txt`]: `leia-me ${versao}`,
  ...extra,
});

/** Instalação falsa: raiz com app/, node/, o .exe e dados/ (banco de verdade, ZapFlow, config.env). */
function instalacao(versao = "0.2.0") {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "atu-"));
  const w = (rel: string, c: string) => { fs.mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true }); fs.writeFileSync(path.join(raiz, rel), c); };
  w("app/iniciar.cjs", `// iniciador ${versao}`);
  w("app/central/server.js", `// central ${versao}`);
  w("app/central/package.json", JSON.stringify({ version: versao }));
  w("app/central/node_modules/x/index.js", "módulo antigo");
  w("node/node.exe", `node antigo ${versao}`);
  w("node/LICENSE", "licença");
  w("Central do Escritorio.exe", `exe ${versao}`);
  w("dados/config.env", "SESSION_SECRET=segredo");
  const base = path.join(raiz, "dados");
  fs.mkdirSync(path.join(base, "zapflow"), { recursive: true });
  const crm = new DatabaseSync(path.join(base, "zapflow", "crm.sqlite"));
  crm.exec(`CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('crm antes')`);
  crm.close();
  const crmAntes = fs.readFileSync(path.join(base, "zapflow", "crm.sqlite"));
  const db = abrirBanco(path.join(base, "central.db"));
  db.prepare(`INSERT INTO clientes (nome, documento) VALUES ('Cliente de antes', '11122233396')`).run();
  const pastaBk = path.join(raiz, "backups");
  gravarConfigBackup(db, { ligado: true, hora: "12:00", pasta: pastaBk, pendrive: "", manter: 30 }, "senha-do-backup-123");
  return { raiz, base, db, pastaBk, crmAntes, ler: (rel: string) => fs.readFileSync(path.join(raiz, rel), "utf8") };
}

test("versão: compara números e lê do package.json; fora do pacote não oferece atualizar", () => {
  assert.equal(compararVersao("0.10.0", "0.9.9"), 1);
  assert.equal(compararVersao("1.0.0", "1.0"), 0);
  assert.equal(compararVersao("0.2.0", "0.2.1"), -1);
  assert.match(versaoAtual().versao, /^\d+\.\d+\.\d+$/);
  assert.equal(noPacote(), false);
  const { raiz } = instalacao();
  assert.equal(noPacote(path.join(raiz, "app", "central")), true);
  assert.deepEqual(versaoAtual(path.join(raiz, "app", "central")), { versao: "0.2.0", data: null });
});

test("zip: lê deflate e stored e recusa arquivo danificado", () => {
  for (const metodo of [0, 8] as const) {
    const z = fazerZip({ "a/b.txt": "olá mundo", "c.bin": Buffer.alloc(5000, 7) }, { metodo });
    const es = listarZip(z);
    assert.deepEqual(es.map((e) => e.nome), ["a/b.txt", "c.bin"]);
    assert.equal(extrairEntrada(z, es[0]).toString(), "olá mundo");
    assert.equal(extrairEntrada(z, es[1]).length, 5000);
  }
  const ruim = fazerZip({ "x.txt": "abc" }, { estragarCrc: "x.txt" });
  assert.throws(() => extrairEntrada(ruim, listarZip(ruim)[0]), /danificado/);
  assert.throws(() => listarZip(Buffer.from("não é zip nenhum, só texto qualquer")), /não é um \.zip/);
});

test("pacote: só programa; recusa dados, caminhos para fora, outro zip e pacote incompleto", () => {
  const ok = conferirPacote(fazerZip(pacote("0.3.0")));
  assert.equal(ok.versao, "0.3.0");
  assert.equal(ok.data, "2026-12-18T10:00:00Z");
  assert.equal(ok.arquivos, 8);
  const recusa = (extra: Record<string, string>, re: RegExp) => assert.throws(() => conferirPacote(fazerZip(pacote("0.3.0", extra))), re);
  recusa({ [`${R}dados/central.db`]: "x" }, /traz dados do escritório/);
  recusa({ [`${R}app/central/data/central.db`]: "x" }, /traz dados do escritório/);
  recusa({ [`${R}app/config.env`]: "x" }, /traz dados do escritório/);
  recusa({ [`${R}app/../../fora.txt`]: "x" }, /Caminho não permitido/);
  recusa({ [`${R}outra-pasta/a.txt`]: "x" }, /não é do programa/);
  recusa({ "Outro/app/a.txt": "x" }, /não é o pacote de atualização/);
  const sem: Record<string, string> = pacote("0.3.0"); delete sem[`${R}node/node.exe`];
  assert.throws(() => conferirPacote(fazerZip(sem)), /falta node\/node\.exe/);
});

test("preparar: exige o backup, recusa versão igual ou mais antiga, extrai sem mexer no programa", () => {
  const { raiz, base, db, pastaBk, ler } = instalacao("0.2.0");
  assert.throws(() => prepararAtualizacao(db, fazerZip(pacote("0.2.0")), { base, atual: "0.2.0" }), /já está na versão 0\.2\.0/);
  assert.throws(() => prepararAtualizacao(db, fazerZip(pacote("0.1.9")), { base, atual: "0.2.0" }), /mais antiga/);
  // sem pasta de backup: não segue
  gravarConfigBackup(db, { ligado: false, hora: "12:00", pasta: "", pendrive: "", manter: 30 });
  assert.throws(() => prepararAtualizacao(db, fazerZip(pacote("0.3.0")), { base, atual: "0.2.0" }), /backup antes de atualizar não deu certo/);
  assert.equal(atualizacaoPreparada(base), null);
  gravarConfigBackup(db, { ligado: true, hora: "12:00", pasta: pastaBk, pendrive: "", manter: 30 });

  const p = prepararAtualizacao(db, fazerZip(pacote("0.3.0")), { base, atual: "0.2.0" });
  assert.deepEqual([p.de, p.para], ["0.2.0", "0.3.0"]);
  assert.match(p.backup, /^central-backup-.*\.czbak$/);
  assert.equal((db.prepare(`SELECT motivo FROM backups_log WHERE ok = 1 ORDER BY id DESC`).get() as { motivo: string }).motivo, "antes-de-atualizar");
  assert.equal(listarBackups(pastaBk).length, 1);
  assert.deepEqual(atualizacaoPreparada(base), p);
  assert.equal(fs.readFileSync(path.join(base, "atualizacao", "nova", "node", "node.exe"), "utf8"), "node novo 0.3.0");
  assert.equal(ler("app/iniciar.cjs"), "// iniciador 0.2.0"); // o programa em uso não muda
  cancelarAtualizacao(base);
  assert.equal(atualizacaoPreparada(base), null);
  assert.ok(!fs.existsSync(path.join(base, "atualizacao", "nova")));
  fs.rmSync(raiz, { recursive: true, force: true });
});

/** Versão nova "falsa": um script node que marca o resultado (ou falha) como o iniciador de verdade. */
function iniciarFalso(script: string) {
  return (marcador: string) => spawn(process.execPath, ["-e", script], {
    env: { ...process.env, MARCADOR: marcador }, stdio: "ignore", detached: true,
  });
}

test("supervisão: a versão nova se confere e fica; dados não são tocados", async () => {
  const { raiz, base, db, ler, crmAntes } = instalacao("0.2.0");
  prepararAtualizacao(db, fazerZip(pacote("0.3.0")), { base, atual: "0.2.0" });
  db.close();
  const s = await supervisionarAtualizacao({ raiz, base, prazoMs: 10_000,
    iniciarNovo: iniciarFalso(`require("fs").writeFileSync(process.env.MARCADOR, JSON.stringify({ ok: true })); setTimeout(() => {}, 300);`) });
  assert.equal(s.estado, "ok");
  assert.equal(ler("app/iniciar.cjs"), "// iniciador 0.3.0");
  assert.equal(ler("node/node.exe"), "node novo 0.3.0");
  assert.equal(ler("Central do Escritorio.exe"), "exe 0.3.0");
  assert.ok(!fs.existsSync(path.join(raiz, "app/central/node_modules/x"))); // a pasta app inteira é a nova
  assert.equal(ler("dados/config.env"), "SESSION_SECRET=segredo");
  assert.ok(fs.readFileSync(path.join(base, "zapflow", "crm.sqlite")).equals(crmAntes));
  const h = historicoAtualizacoes(base);
  assert.deepEqual([h.at(-1)!.de, h.at(-1)!.para, h.at(-1)!.ok], ["0.2.0", "0.3.0", true]);
  assert.ok(!fs.existsSync(path.join(base, "atualizacao", "anterior")));
  assert.ok(!fs.existsSync(path.join(base, "atualizacao", "nova")));
  fs.rmSync(raiz, { recursive: true, force: true });
});

test("supervisão: se a versão nova falhar, volta o programa e o banco de antes", async () => {
  for (const caso of [
    { nome: "fechou com erro", script: `const fs=require("fs");fs.writeFileSync(process.env.BANCO,"estragado");fs.writeFileSync(process.env.CRM,"crm mexido");process.exit(1);`, motivo: /fechou \(código 1\)/ },
    { nome: "conferência falhou", script: `require("fs").writeFileSync(process.env.MARCADOR, JSON.stringify({ ok: false, motivo: "migração não aplicada: 099" }));setTimeout(()=>{},5000);`, motivo: /migração não aplicada: 099/ },
    { nome: "travou", script: `setTimeout(() => {}, 60000);`, motivo: /não respondeu a tempo/ },
  ]) {
    const { raiz, base, db, ler, crmAntes } = instalacao("0.2.0");
    prepararAtualizacao(db, fazerZip(pacote("0.3.0")), { base, atual: "0.2.0" });
    db.close();
    const banco = path.join(base, "central.db");
    const antes = fs.readFileSync(banco);
    let pid = 0;
    const s = await supervisionarAtualizacao({ raiz, base, prazoMs: 1500,
      iniciarNovo: (m) => {
        const f = spawn(process.execPath, ["-e", caso.script], { env: { ...process.env, MARCADOR: m, BANCO: banco, CRM: path.join(base, "zapflow", "crm.sqlite") }, stdio: "ignore", detached: true });
        pid = f.pid!;
        return f;
      } });
    assert.equal(s.estado, "voltou", caso.nome);
    assert.match((s as { motivo: string }).motivo, caso.motivo, caso.nome);
    assert.equal(ler("app/iniciar.cjs"), "// iniciador 0.2.0", caso.nome);
    assert.equal(ler("app/central/node_modules/x/index.js"), "módulo antigo");
    assert.equal(ler("node/node.exe"), "node antigo 0.2.0");
    assert.ok(!fs.existsSync(path.join(raiz, "node", "node-novo")));
    assert.equal(ler("Central do Escritorio.exe"), "exe 0.2.0");
    assert.ok(fs.readFileSync(banco).equals(antes), caso.nome);
    assert.ok(fs.readFileSync(path.join(base, "zapflow", "crm.sqlite")).equals(crmAntes), caso.nome);
    const d = abrirBanco(banco);
    assert.equal((d.prepare(`SELECT nome FROM clientes WHERE documento = '11122233396'`).get() as { nome: string }).nome, "Cliente de antes");
    d.close();
    const h = historicoAtualizacoes(base).at(-1)!;
    assert.equal(h.ok, false);
    assert.equal(atualizacaoPreparada(base), null); // não tenta de novo sozinha
    assert.throws(() => process.kill(pid, 0)); // a versão nova foi fechada
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

test("conferência do banco: íntegro e com todas as migrações", () => {
  const db = abrirBanco(":memory:");
  assert.equal(conferirBanco(db, listarMigracoes(db)), null);
  assert.equal(conferirBanco(db, [{ id: "099-nova", aplicada_em: null }]), "migração não aplicada: 099-nova");
});
