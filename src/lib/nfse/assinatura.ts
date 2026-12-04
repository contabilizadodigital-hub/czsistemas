import { SignedXml } from "xml-crypto";

/**
 * Assinatura digital XMLDSig "enveloped" do elemento com atributo Id (infDPS ou infPedReg), com o certificado A1.
 * Canonicalização C14N 1.0 e RSA-SHA256, como nos demais documentos fiscais eletrônicos.
 * A Signature entra como último filho do elemento raiz (DPS ou pedRegEvento), conforme o XSD.
 */
export function assinarXml(xml: string, elemento: "infDPS" | "infPedReg", chavePem: string, certPem: string): string {
  const certBase64 = certPem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, "").replace(/\s+/g, "");
  const sig = new SignedXml({
    privateKey: chavePem,
    publicCert: certPem,
    signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    canonicalizationAlgorithm: "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
    getKeyInfoContent: () => `<X509Data><X509Certificate>${certBase64}</X509Certificate></X509Data>`,
  });
  sig.addReference({
    xpath: `//*[local-name(.)='${elemento}']`,
    transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"],
    digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
  });
  sig.computeSignature(xml, { location: { reference: `//*[local-name(.)='${elemento}']`, action: "after" } });
  return sig.getSignedXml();
}

/** Confere a assinatura (usado nos testes e antes de enviar). */
export function assinaturaValida(xmlAssinado: string, certPem: string): boolean {
  const doc = xmlAssinado;
  const m = /<Signature[\s\S]*<\/Signature>/.exec(doc);
  if (!m) return false;
  const sig = new SignedXml({ publicCert: certPem });
  sig.loadSignature(m[0]);
  try { return sig.checkSignature(doc); } catch { return false; }
}
