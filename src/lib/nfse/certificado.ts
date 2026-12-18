import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import forge from "node-forge";
import { normalizarDocumento } from "../formatos.ts";

/**
 * Certificado digital A1 (.pfx) do escritório.
 * - Tabela nfse_certificado (migração 002-nfse). Guardado criptografado (AES-256-GCM) no banco; a chave fica fora do banco e do repositório:
 *   variável NFSE_CHAVE (32 bytes em base64/hex) ou, se não houver, o arquivo ".chave-nfse" na pasta de dados.
 * - Nunca vai para o navegador, nem para os logs. As telas só recebem titular, CNPJ e validade.
 */

type DB = DatabaseSync;

export type InfoCertificado = { titular: string; documento: string | null; validoDe: string; validoAte: string; emissor: string };
export type CertificadoAberto = InfoCertificado & { chavePem: string; certPem: string };

/** Lê o .pfx com a senha. Usa node-forge porque muitos A1 vêm com criptografia antiga (RC2/3DES) que o OpenSSL 3 recusa. */
export function abrirPfx(pfx: Buffer, senha: string): CertificadoAberto {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(pfx.toString("binary"))), false, senha);
  } catch (e) {
    const m = String((e as Error).message);
    throw new Error(/password|MAC|Invalid/i.test(m) ? "Senha do certificado incorreta (ou arquivo não é um .pfx)." : "Não consegui ler o arquivo do certificado (.pfx).");
  }
  const chaves = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ].filter((b) => b.key);
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? []).filter((b) => b.cert);
  if (!chaves.length || !certs.length) throw new Error("O .pfx não tem a chave privada e o certificado.");
  const chave = chaves[0].key as forge.pki.rsa.PrivateKey;
  // o certificado do titular é o que corresponde à chave privada (o arquivo pode trazer a cadeia junto)
  const doTitular = certs.find((b) => {
    const pub = b.cert!.publicKey as forge.pki.rsa.PublicKey;
    return pub.n && pub.n.equals(chave.n);
  })?.cert ?? certs[0].cert!;
  return { ...infoDe(doTitular), chavePem: forge.pki.privateKeyToPem(chave), certPem: forge.pki.certificateToPem(doTitular) };
}

function infoDe(c: forge.pki.Certificate): InfoCertificado {
  const cn = String(c.subject.getField("CN")?.value ?? "");
  // ICP-Brasil: CNPJ no OtherName 2.16.76.1.3.3 do subjectAltName; muitos certificados também trazem "RAZAO:CNPJ" no CN
  let documento: string | null = null;
  const alt = c.getExtension("subjectAltName") as { altNames?: { type: number; value: unknown }[] } | null;
  const bruto = forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes();
  const pos = bruto.indexOf(forge.asn1.oidToDer("2.16.76.1.3.3").getBytes());
  if (pos >= 0) { const m = /[0-9A-Z]{12}\d{2}/.exec(bruto.slice(pos, pos + 64)); if (m) documento = m[0]; }
  if (!documento) { const m = /:([0-9A-Z]{12}\d{2}|\d{11})$/.exec(cn); if (m) documento = m[1]; }
  void alt;
  return {
    titular: cn.replace(/:\d{11,14}$/, ""),
    documento,
    validoDe: c.validity.notBefore.toISOString(),
    validoAte: c.validity.notAfter.toISOString(),
    emissor: String(c.issuer.getField("CN")?.value ?? ""),
  };
}

/* ------------------------------ criptografia ------------------------------ */

function chaveMestra(): Buffer {
  const env = process.env.NFSE_CHAVE?.trim();
  if (env) {
    const b = /^[0-9a-f]{64}$/i.test(env) ? Buffer.from(env, "hex") : Buffer.from(env, "base64");
    if (b.length !== 32) throw new Error("NFSE_CHAVE deve ter 32 bytes (64 caracteres hex ou base64).");
    return b;
  }
  const base = process.env.DATABASE_PATH ? path.dirname(process.env.DATABASE_PATH) : path.join(process.cwd(), "data");
  const arq = path.join(base, ".chave-nfse");
  if (!fs.existsSync(arq)) {
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(arq, crypto.randomBytes(32).toString("base64"), { mode: 0o600 });
  }
  return Buffer.from(fs.readFileSync(arq, "utf8").trim(), "base64");
}

export function cifrar(dados: Buffer, chave = chaveMestra()): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", chave, iv);
  const corpo = Buffer.concat([c.update(dados), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), corpo]);
}

export function decifrar(dados: Buffer, chave = chaveMestra()): Buffer {
  const iv = dados.subarray(0, 12), tagAuth = dados.subarray(12, 28), corpo = dados.subarray(28);
  const d = crypto.createDecipheriv("aes-256-gcm", chave, iv);
  d.setAuthTag(tagAuth);
  return Buffer.concat([d.update(corpo), d.final()]);
}

/* ------------------------------ guardar / ler ------------------------------ */

/** Confere o arquivo e a senha e guarda criptografado. Devolve só as informações públicas. */
export function guardarCertificado(db: DB, pfx: Buffer, senha: string, cnpjEscritorio?: string): InfoCertificado & { aviso?: string } {
  const c = abrirPfx(pfx, senha);
  db.prepare(`INSERT INTO nfse_certificado (id, pfx_cifrado, senha_cifrada, titular, documento, valido_de, valido_ate, emissor, enviado_em)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET pfx_cifrado = excluded.pfx_cifrado, senha_cifrada = excluded.senha_cifrada, titular = excluded.titular,
        documento = excluded.documento, valido_de = excluded.valido_de, valido_ate = excluded.valido_ate, emissor = excluded.emissor, enviado_em = excluded.enviado_em`)
    .run(cifrar(pfx), cifrar(Buffer.from(senha, "utf8")), c.titular, c.documento, c.validoDe, c.validoAte, c.emissor);
  const cnpj = normalizarDocumento(cnpjEscritorio);
  const aviso = cnpj && c.documento && c.documento.slice(0, 8) !== cnpj.slice(0, 8)
    ? "O CNPJ do certificado é de outra empresa. A Sefin Nacional recusa a assinatura de quem não é o prestador (ou procurador)." : undefined;
  return { titular: c.titular, documento: c.documento, validoDe: c.validoDe, validoAte: c.validoAte, emissor: c.emissor, aviso };
}

export function infoCertificado(db: DB): (InfoCertificado & { enviadoEm: string; diasParaVencer: number }) | null {
  const r = db.prepare(`SELECT titular, documento, valido_de, valido_ate, emissor, enviado_em FROM nfse_certificado WHERE id = 1`).get() as Record<string, string> | undefined;
  if (!r) return null;
  return { titular: r.titular, documento: r.documento, validoDe: r.valido_de, validoAte: r.valido_ate, emissor: r.emissor, enviadoEm: r.enviado_em,
    diasParaVencer: Math.floor((Date.parse(r.valido_ate) - Date.now()) / 86_400_000) };
}

/** Abre o certificado guardado (só no servidor, na hora de assinar/conectar). */
export function certificadoGuardado(db: DB): CertificadoAberto | null {
  const r = db.prepare(`SELECT pfx_cifrado, senha_cifrada FROM nfse_certificado WHERE id = 1`).get() as { pfx_cifrado: Uint8Array; senha_cifrada: Uint8Array } | undefined;
  if (!r) return null;
  return abrirPfx(decifrar(Buffer.from(r.pfx_cifrado)), decifrar(Buffer.from(r.senha_cifrada)).toString("utf8"));
}

export function removerCertificado(db: DB) {
  db.prepare(`DELETE FROM nfse_certificado WHERE id = 1`).run();
}
