import forge from "node-forge";

/** Gera um .pfx de TESTE (autoassinado, sem valor jurídico) com o CNPJ no OtherName 2.16.76.1.3.3, como os da ICP-Brasil. */
export function pfxDeTeste(cnpj = "11222333000181", senha = "teste123", dias = 365): { pfx: Buffer; senha: string; certPem: string; chavePem: string } {
  const chaves = forge.pki.rsa.generateKeyPair(2048);
  const c = forge.pki.createCertificate();
  c.publicKey = chaves.publicKey;
  c.serialNumber = "01" + forge.util.bytesToHex(forge.random.getBytesSync(8));
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + dias * 86_400_000);
  const nome = [{ name: "commonName", value: `ESCRITORIO TESTE LTDA:${cnpj}` }, { name: "countryName", value: "BR" }];
  c.setSubject(nome); c.setIssuer(nome);
  // subjectAltName com otherName (SEQUENCE { [0] { OID, [0] { OCTET STRING } } }), montado à mão
  const A = forge.asn1;
  const san = A.toDer(A.create(A.Class.UNIVERSAL, A.Type.SEQUENCE, true, [
    A.create(A.Class.CONTEXT_SPECIFIC, 0, true, [
      A.create(A.Class.UNIVERSAL, A.Type.OID, false, A.oidToDer("2.16.76.1.3.3").getBytes()),
      A.create(A.Class.CONTEXT_SPECIFIC, 0, true, [A.create(A.Class.UNIVERSAL, A.Type.OCTETSTRING, false, cnpj)]),
    ]),
  ])).getBytes();
  c.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", digitalSignature: true, nonRepudiation: true, keyEncipherment: true },
    { id: "2.5.29.17", value: san },
  ]);
  c.sign(chaves.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(chaves.privateKey, [c], senha, { algorithm: "3des" });
  return { pfx: Buffer.from(forge.asn1.toDer(p12).getBytes(), "binary"), senha,
    certPem: forge.pki.certificateToPem(c), chavePem: forge.pki.privateKeyToPem(chaves.privateKey) };
}
