import { test } from "node:test";
import assert from "node:assert/strict";
import { abrirBanco } from "../src/lib/db.ts";
import { criarUsuario, conferirSenha, buscarPorEmail } from "../src/lib/usuarios.ts";
import {
  base32, deBase32, codigoTotp, conferirTotp, gerarCodigosRecuperacao, codigosRestantes, usarCodigoRecuperacao,
  redefinirComCodigo, iniciarDuasEtapas, confirmarDuasEtapas, duasEtapasAtiva, conferirSegundaEtapa, redefinirAdminLocal,
  duasEtapasPendente, passoAtual,
} from "../src/lib/acesso.ts";

process.env.NFSE_CHAVE = "ab".repeat(32);

function banco() {
  const db = abrirBanco(":memory:");
  const id = criarUsuario(db, { nome: "Ana", email: "ana@x.com", senha: "senha123", papel: "admin" });
  return { db, id };
}

test("TOTP bate com os vetores da RFC 6238 (SHA1, 8 dígitos → últimos 6)", () => {
  const seg = Buffer.from("12345678901234567890");
  // RFC 6238, T=59 → 94287082 ; T=1111111109 → 07081804 ; T=2000000000 → 69279037
  assert.equal(codigoTotp(seg, Math.floor(59 / 30)), "287082");
  assert.equal(codigoTotp(seg, Math.floor(1111111109 / 30)), "081804");
  assert.equal(codigoTotp(seg, Math.floor(2000000000 / 30)), "279037");
  assert.equal(base32(Buffer.from("12345678901234567890")), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual(deBase32("GEZD GNBV GY3T QOJQ GEZDGNBVGY3TQOJQ"), seg);
  const agora = 1_700_000_000_000;
  const c = codigoTotp(seg, passoAtual(agora));
  assert.equal(conferirTotp(seg, c, agora), passoAtual(agora));
  assert.equal(conferirTotp(seg, c, agora + 30_000), passoAtual(agora)); // relógio 30 s adiantado
  assert.equal(conferirTotp(seg, c, agora + 90_000), null);
  assert.equal(conferirTotp(seg, "12345", agora), null);
});

test("códigos de recuperação: uso único, só hash guardado, gerar de novo invalida os antigos", () => {
  const { db, id } = banco();
  const cods = gerarCodigosRecuperacao(db, id);
  assert.equal(cods.length, 10);
  assert.equal(new Set(cods).size, 10);
  assert.ok(cods.every((c) => /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(c)));
  const guardados = db.prepare(`SELECT hash FROM codigos_recuperacao`).all() as { hash: string }[];
  assert.ok(guardados.every((g) => !cods.some((c) => g.hash.includes(c))));
  assert.equal(usarCodigoRecuperacao(db, id, cods[0].toLowerCase().replace("-", " ")), true);
  assert.equal(usarCodigoRecuperacao(db, id, cods[0]), false); // já usado
  assert.equal(codigosRestantes(db, id), 9);
  const novos = gerarCodigosRecuperacao(db, id);
  assert.equal(usarCodigoRecuperacao(db, id, cods[1]), false);
  assert.equal(usarCodigoRecuperacao(db, id, novos[1]), true);
});

test("esqueci a senha: troca com código, derruba sessões e recusa código errado", () => {
  const { db, id } = banco();
  const [c1] = gerarCodigosRecuperacao(db, id);
  const versao = () => (db.prepare(`SELECT sessao_versao v FROM usuarios WHERE id=?`).get(id) as { v: number }).v;
  const antes = versao();
  assert.equal(redefinirComCodigo(db, "ana@x.com", "AAAA-BBBB", "novaSenha9").ok, false);
  assert.equal(redefinirComCodigo(db, "outro@x.com", c1, "novaSenha9").ok, false);
  assert.deepEqual(redefinirComCodigo(db, "ana@x.com", c1, "curta"), { ok: false, erro: "A senha precisa ter pelo menos 8 caracteres." });
  assert.deepEqual(redefinirComCodigo(db, " ANA@x.com ", c1, "novaSenha9"), { ok: true });
  assert.ok(conferirSenha("novaSenha9", buscarPorEmail(db, "ana@x.com")!.senha_hash));
  assert.equal(versao(), antes + 1);
  assert.equal(redefinirComCodigo(db, "ana@x.com", c1, "outraSenha9").ok, false); // código gasto
  const eventos = (db.prepare(`SELECT evento FROM auditoria`).all() as { evento: string }[]).map((e) => e.evento);
  assert.ok(eventos.includes("senha_recuperada") && eventos.includes("recuperacao_falhou"));
});

test("duas etapas: segredo criptografado, ativa com o primeiro código, não aceita repetir, código de recuperação vale", () => {
  const { db, id } = banco();
  const { chave, uri } = iniciarDuasEtapas(db, id, "Escritório Teste");
  assert.match(uri, /^otpauth:\/\/totp\/Escrit%C3%B3rio%20Teste%3Aana%40x\.com\?secret=[A-Z2-7]+&issuer=/);
  const seg = deBase32(chave);
  const bruto = db.prepare(`SELECT totp_pendente p FROM usuarios WHERE id=?`).get(id) as { p: Uint8Array };
  assert.ok(!Buffer.from(bruto.p).includes(seg)); // guardado cifrado
  assert.deepEqual(duasEtapasPendente(db, id, "Escritório Teste"), { chave, uri });
  const t = 1_800_000_000_000;
  assert.equal(duasEtapasAtiva(db, id), false);
  assert.equal(confirmarDuasEtapas(db, id, "000000", t), codigoTotp(seg, passoAtual(t)) === "000000");
  assert.equal(confirmarDuasEtapas(db, id, codigoTotp(seg, passoAtual(t)), t), true);
  assert.equal(duasEtapasAtiva(db, id), true);
  // o mesmo código (mesmo passo) não serve de novo; o do passo seguinte serve
  assert.equal(conferirSegundaEtapa(db, id, codigoTotp(seg, passoAtual(t)), t), null);
  assert.equal(conferirSegundaEtapa(db, id, codigoTotp(seg, passoAtual(t) + 1), t + 30_000), "app");
  const [c] = gerarCodigosRecuperacao(db, id);
  assert.equal(conferirSegundaEtapa(db, id, c, t), "recuperacao");
  assert.equal(conferirSegundaEtapa(db, id, c, t), null);
});

test("Redefinir-senha-admin: senha temporária, desliga duas etapas, audita", () => {
  const { db, id } = banco();
  criarUsuario(db, { nome: "Bia", email: "bia@x.com", senha: "senha123", papel: "financeiro" });
  const { chave } = iniciarDuasEtapas(db, id, "E");
  confirmarDuasEtapas(db, id, codigoTotp(deBase32(chave), passoAtual()));
  assert.throws(() => redefinirAdminLocal(db, "bia@x.com"), /Administrador não encontrado/);
  const r = redefinirAdminLocal(db);
  assert.equal(r.email, "ana@x.com");
  assert.ok(conferirSenha(r.senha, buscarPorEmail(db, "ana@x.com")!.senha_hash));
  assert.equal(duasEtapasAtiva(db, id), false);
  const u = db.prepare(`SELECT trocar_senha FROM usuarios WHERE id=?`).get(id) as { trocar_senha: number };
  assert.equal(u.trocar_senha, 1);
  const a = db.prepare(`SELECT evento, detalhe FROM auditoria WHERE evento='senha_redefinida_local'`).get() as { detalhe: string };
  assert.ok(a && !a.detalhe.includes(r.senha));
});
