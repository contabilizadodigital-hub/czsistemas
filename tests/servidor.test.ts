import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { empacotar } from "../src/lib/backup.ts";
import { lerEnv, pastaPublica, pegarVez, problemaEndereco, trazerBackup } from "../src/lib/servidor.ts";

const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), "central-srv-"));
const backup = () => empacotar([{ nome: "central.db", dados: Buffer.from("banco") }, { nome: "config.env", dados: Buffer.from("SESSION_SECRET=x") }, { nome: ".chave-nfse", dados: Buffer.from("chave") }], "senha-do-backup");
const comBackup = (senha: string | null = "senha-do-backup\r\n") => {
  const d = pasta(); fs.mkdirSync(path.join(d, "trazer")); fs.writeFileSync(path.join(d, "trazer", "central-backup-1.czbak"), backup());
  if (senha !== null) fs.writeFileSync(path.join(d, "trazer", "senha.txt"), senha); return d;
};

test("servidor: recusa pasta pública e endereço sem https", () => {
  assert.ok(pastaPublica("/home/conta/public_html/central") && pastaPublica("/home/conta/www/x"));
  assert.ok(!pastaPublica("/home/conta/central-escritorio/dados"));
  assert.equal(problemaEndereco("https://central.exemplo.com.br"), null);
  assert.equal(problemaEndereco("http://localhost:3000"), null);
  assert.match(problemaEndereco("http://central.exemplo.com.br")!, /https/);
  assert.match(problemaEndereco("https://exemplo.com.br/admin")!, /subdomínio/);
  assert.match(problemaEndereco(undefined)!, /CENTRAL_PUBLIC_URL/);
});

test("servidor: traz o backup do computador e apaga a senha", () => {
  const d = comBackup();
  assert.equal(trazerBackup(d, false), "central-backup-1.czbak");
  assert.equal(fs.readFileSync(path.join(d, "central.db"), "utf8"), "banco");
  assert.equal(fs.readFileSync(path.join(d, ".chave-nfse"), "utf8"), "chave");
  assert.ok(!fs.existsSync(path.join(d, "trazer", "senha.txt")), "a senha não fica no servidor");
  assert.ok(fs.existsSync(path.join(d, "backups", "central-backup-1.czbak")));
  assert.equal(trazerBackup(d, true), null, "segunda abertura não faz nada");
});

test("servidor: nunca passa por cima de uma Central com dados, nem segue com senha errada", () => {
  const d = comBackup(); fs.writeFileSync(path.join(d, "central.db"), "meus dados");
  assert.throws(() => trazerBackup(d, true), /já tem dados/);
  assert.equal(fs.readFileSync(path.join(d, "central.db"), "utf8"), "meus dados");
  const e = comBackup("errada"); assert.throws(() => trazerBackup(e, false)); assert.ok(!fs.existsSync(path.join(e, "central.db")));
  assert.throws(() => trazerBackup(comBackup(null), false), /senha\.txt/);
});

test("servidor: só uma Central por vez; a que caiu não prende a próxima", async () => {
  const d = pasta(); const soltar = await pegarVez(d, 50);
  assert.ok(soltar); assert.equal(await pegarVez(d, 50), null);
  soltar!(); const b = await pegarVez(d, 50); assert.ok(b);
  fs.utimesSync(path.join(d, "em-uso.txt"), new Date(0), new Date(0)); // travou sem soltar
  const c = await pegarVez(d, 50); assert.ok(c); b!(); assert.equal(await pegarVez(d, 50), null, "a antiga não solta a vez da nova"); c!();
});

test("servidor: lê o servidor.env com BOM, comentário e aspas", () => {
  const f = path.join(pasta(), "servidor.env"); fs.writeFileSync(f, '\uFEFFCENTRAL_PUBLIC_URL="https://a.b"\r\n# PORT=1\r\n');
  assert.deepEqual(lerEnv(f), { CENTRAL_PUBLIC_URL: "https://a.b" });
});
