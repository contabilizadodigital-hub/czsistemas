/** De onde veio o contato: canal usado no relatório "Origem dos clientes". */
export const CANAIS: Record<string, string> = {
  google_ads: "Google Ads", google_organic: "Google (orgânico)", meta_ads: "Meta Ads (Face/Insta)", instagram: "Instagram (orgânico)",
  facebook: "Facebook (orgânico)", tiktok: "TikTok", youtube: "YouTube", referral: "Indicação / parceria", email: "E-mail",
  site: "Site", other: "Outros", direct: "Sem origem registrada",
};
export const nomeCanal = (c: string) => CANAIS[c] ?? c;

const limpo = (s: string | null | undefined) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Canal pela origem de campanha (utm) ou pelo que foi escrito em "De onde veio". */
export function canalDe(o: { fonte?: string | null; meio?: string | null; clique?: string | null }): string {
  const s = limpo(o.fonte), pago = /cpc|ppc|paid|ads|pago|cpm|display/.test(limpo(o.meio)) || /\bads\b/.test(s);
  if (o.clique || (s.includes("google") && pago)) return "google_ads";
  if (s.includes("google")) return "google_organic";
  if ((/facebook|meta|instagram/.test(s) || s === "fb" || s === "ig") && pago) return "meta_ads";
  if (s.includes("instagram") || s === "ig" || s === "insta") return "instagram";
  if (s.includes("facebook") || s === "fb") return "facebook";
  if (s.includes("tiktok")) return "tiktok";
  if (s.includes("youtube")) return "youtube";
  if (/indica|referral|parceir/.test(s) || limpo(o.meio) === "referral") return "referral";
  if (/e-?mail/.test(s) || limpo(o.meio) === "email") return "email";
  if (s.includes("site") || limpo(o.meio) === "site") return "site";
  return s ? "other" : "direct";
}
/** Rótulo curto guardado no contato (o mesmo da lista "De onde veio"). */
export const rotuloDoCanal = (canal: string): string | null =>
  canal === "direct" ? null : canal === "instagram" || canal === "meta_ads" ? "Instagram" : canal.startsWith("google") ? "Google" : canal === "referral" ? "Indicação" : canal === "site" ? "Site" : CANAIS[canal]?.replace(/ \(.*/, "") ?? "Outro";
