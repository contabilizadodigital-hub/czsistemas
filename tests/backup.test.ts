import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { abrirBanco } from "../src/lib/db.ts";
import {
  empacotar, desempacotar, fazerBackup, gravarConfigBackup, lerConfigBackup, listarBackups, testarBackup,
  situacaoBackup, horaDoAutomatico, prepararRestauracao, aplicarRestauracaoPendente, restauracaoPendente, juntarItens,
} from "../src/lib/backup.ts";

process.env.NFSE_CHAVE = "cd".repeat(32);

function ambiente() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "bk-dados-"));
  const destino = fs.mkdtempSync(path.join(os.tmpdir(), "bk-destino-"));
  const banco = path.join(base, "central.db");
  const db = abrirBanco(banco);
  db.prepare(`INSERT INTO clientes (nome) VALUES ('Cliente A')`).run();
  fs.writeFileSync(path.join(base, "config.env"), "SESSION_SECRET=abc\n");
  fs.mkdirSync(path.join(base, "zapflow", "auth"), { recursive: true });
  fs.writeFileSync(path.join(base, "zapflow", "auth", "creds.json"), '{"a":1}');
  const zap = new DatabaseSync(path.join(base, "zapflow", "crm.sqlite"));
  zap.exec("PRAGMA journal_mode=WAL; CREATE TABLE t (x); INSERT INTO t VALUES (42);"); // fica aberto, como o ZapFlow rodando
  return { base, destino, banco, db, zap };
}

test("formato: só abre com a senha certa e detecta arquivo alterado", () => {
  const pacote = empacotar([{ nome: "a.txt", dados: Buffer.from("olá") }, { nome: "z/b.bin", dados: Buffer.alloc(3, 7) }], "senha-do-backup");
  assert.ok(!pacote.includes(Buffer.from("olá")));
  assert.deepEqual(desempacotar(pacote, "senha-do-backup").map((i) => [i.nome, i.dados.toString("hex")]), [["a.txt", Buffer.from("olá").toString("hex")], ["z/b.bin", "070707"]]);
  assert.throws(() => desempacotar(pacote, "outra-senha-qualquer"), /Senha do backup errada/);
  const mexido = Buffer.from(pacote); mexido[50] ^= 1;
  assert.throws(() => desempacotar(mexido, "senha-do-backup"), /danificado/);
  assert.throws(() => desempacotar(Buffer.from("qualquer coisa que não é backup"), "x"), /não é um backup/);
  assert.throws(() => desempacotar(empacotar([{ nome: "../fora.txt", dados: Buffer.from("x") }], "s"), "s"), /danificado/);
});

test("configuração: senha guardada criptografada e validações", () => {
  const { db, destino } = ambiente();
  assert.throws(() => gravarConfigBackup(db, { ligado: true, hora: "12:00", pasta: destino, pendrive: "", manter: 30 }), /senha do backup/);
  assert.throws(() => gravarConfigBackup(db, { ligado: true, hora: "25:00", pasta: destino, pendrive: "", manter: 30 }, "senhaforte123"), /Hora/);
  assert.throws(() => gravarConfigBackup(db, { ligado: true, hora: "12:00", pasta: destino, pendrive: "", manter: 30 }, "curta"), /10 caracteres/);
  gravarConfigBackup(db, { ligado: true, hora: "12:00", pasta: destino, pendrive: "", manter: 30 }, "senhaforte123");
  const bruto = (db.prepare(`SELECT valor FROM configuracoes WHERE chave='backup'`).get() as { valor: string }).valor;
  assert.ok(!bruto.includes("senhaforte123"));
  gravarConfigBackup(db, { ligado: true, hora: "08:30", pasta: destino, pendrive: "", manter: 5 }); // sem senha = mantém
  assert.equal(lerConfigBackup(db).senha, "senhaforte123");
  assert.equal(lerConfigBackup(db).hora, "08:30");
});

test("backup completo (banco, config, zapflow aberto), pendrive, últimos N e teste", () => {
  const { base, destino, db } = ambiente();
  const pendrive = fs.mkdtempSync(path.join(os.tmpdir(), "bk-pen-"));
  gravarConfigBackup(db, { ligado: true, hora: "12:00", pasta: destino, pendrive, manter: 2 }, "senhaforte123");
  const nomes = juntarItens(db, base).map((i) => i.nome).sort();
  assert.deepEqual(nomes, [".chave-nfse", "central.db", "config.env", "zapflow/auth/creds.json", "zapflow/crm.sqlite"].filter((n) => n !== ".chave-nfse" || fs.existsSync(path.join(base, ".chave-nfse"))));
  for (let i = 0; i < 3; i++) assert.equal(fazerBackup(db, "manual", new Date(2026, 11, 7, 10, 0, i), base).ok, true);
  assert.equal(listarBackups(destino).length, 2);
  assert.equal(listarBackups(pendrive).length, 2);
  const [ultimo] = listarBackups(destino);
  assert.match(ultimo.nome, /^central-backup-2026-12-07-10-00-02\.czbak$/);
  const t = testarBackup(ultimo.arquivo, "senhaforte123");
  assert.deepEqual([t.ok, t.clientes], [true, 1]);
  assert.equal(testarBackup(ultimo.arquivo, "errada-errada").ok, false);
  // o banco do ZapFlow foi copiado de forma consistente, mesmo aberto
  const itens = desempacotar(fs.readFileSync(ultimo.arquivo), "senhaforte123");
  const tmp = path.join(os.tmpdir(), `zap-${Date.now()}.sqlite`);
  fs.writeFileSync(tmp, itens.find((i) => i.nome === "zapflow/crm.sqlite")!.dados);
  assert.equal((new DatabaseSync(tmp).prepare("SELECT x FROM t").get() as { x: number }).x, 42);
  // pendrive desconectado: backup principal continua certo, com aviso
  fs.rmSync(pendrive, { recursive: true });
  const r = fazerBackup(db, "manual", new Date(2026, 11, 7, 11), base);
  assert.equal(r.ok, true);
  assert.match(r.avisos.join(), /Pendrive: não conectado/);
});

test("situação e alerta do Meu dia; automático uma vez por dia depois da hora", () => {
  const { base, destino, db } = ambiente();
  assert.equal(situacaoBackup(db).alerta, "Backup automático desligado.");
  gravarConfigBackup(db, { ligado: true, hora: "12:00", pasta: destino, pendrive: "", manter: 30 }, "senhaforte123");
  const meioDia = new Date(); meioDia.setHours(12, 30, 0, 0);
  const cedo = new Date(meioDia); cedo.setHours(9);
  assert.equal(horaDoAutomatico(db, cedo), false);
  assert.equal(horaDoAutomatico(db, meioDia), true);
  fazerBackup(db, "automatico", meioDia, base);
  db.prepare(`UPDATE backups_log SET criado_em = ?`).run(new Date(meioDia).toISOString().slice(0, 19).replace("T", " "));
  assert.equal(horaDoAutomatico(db, new Date(meioDia.getTime() + 3600_000)), false);
  assert.equal(situacaoBackup(db, meioDia).alerta, null);
  assert.match(situacaoBackup(db, new Date(meioDia.getTime() + 3 * 86400_000)).alerta!, /há 3 dia/);
  fs.rmSync(destino, { recursive: true });
  fs.writeFileSync(destino, "arquivo no lugar da pasta"); // destino inválido
  assert.equal(fazerBackup(db, "manual", new Date(), base).ok, false);
  assert.match(situacaoBackup(db).alerta!, /falhou/);
});

test("restaurar: guarda o estado atual, prepara e aplica ao abrir de novo", () => {
  const { base, destino, banco, db, zap } = ambiente();
  gravarConfigBackup(db, { ligado: true, hora: "12:00", pasta: destino, pendrive: "", manter: 30 }, "senhaforte123");
  const r = fazerBackup(db, "manual", new Date(2026, 0, 1), base);
  db.prepare(`INSERT INTO clientes (nome) VALUES ('Depois do backup')`).run();
  assert.equal(prepararRestauracao(db, r.arquivo!, "senha-errada!!", base).ok, false);
  const p = prepararRestauracao(db, r.arquivo!, "senhaforte123", base);
  assert.equal(p.ok, true);
  assert.match(path.basename(p.seguranca!), /antes-de-restaurar/);
  assert.equal(restauracaoPendente(base)!.origem, path.basename(r.arquivo!));
  db.close(); zap.close(); // a Central fecha
  assert.equal(aplicarRestauracaoPendente(base, banco), path.basename(r.arquivo!));
  assert.equal(restauracaoPendente(base), null);
  const novo = abrirBanco(banco);
  assert.deepEqual((novo.prepare(`SELECT nome FROM clientes ORDER BY id`).all() as { nome: string }[]).map((c) => c.nome), ["Cliente A"]);
  assert.ok(fs.readdirSync(base).some((f) => f.startsWith("antes-da-restauracao-")));
  assert.equal(aplicarRestauracaoPendente(base, banco), null); // nada pendente
  // o backup de segurança tem o cliente que entrou depois
  const seg = desempacotar(fs.readFileSync(p.seguranca!), "senhaforte123").find((i) => i.nome === "central.db")!;
  const tmp = path.join(os.tmpdir(), `seg-${Date.now()}.db`); fs.writeFileSync(tmp, seg.dados);
  assert.equal((new DatabaseSync(tmp).prepare(`SELECT COUNT(*) n FROM clientes`).get() as { n: number }).n, 2);
});
