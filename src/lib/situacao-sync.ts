/** "há 4 min", "há 2 h", "em 01/12". */
export function desde(iso: string, agora = Date.now()): string {
  const t = Date.parse(iso.includes("T") || iso.endsWith("Z") ? iso : iso.replace(" ", "T") + "Z");
  if (Number.isNaN(t)) return "";
  const min = Math.max(0, Math.round((agora - t) / 60000));
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  if (min < 24 * 60) return `há ${Math.round(min / 60)} h`;
  const d = new Date(t).toISOString().slice(0, 10);
  return `em ${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

/**
 * Situação da sincronização no topo do Painel.
 * Verde: em dia. Amarelo: passou 3× o intervalo marcado (ou 1 dia, com o automático desligado). Cinza: nunca sincronizou.
 */
export function situacaoSync(ultima: string | null, intervaloMin: number, agora = Date.now()): { tom: "ok" | "warn" | "inativo"; texto: string } {
  if (!ultima) return { tom: "inativo", texto: "ainda não sincronizado" };
  const t = Date.parse(ultima.includes("T") || ultima.endsWith("Z") ? ultima : ultima.replace(" ", "T") + "Z");
  const limite = (intervaloMin > 0 ? intervaloMin * 3 : 24 * 60) * 60_000;
  return { tom: agora - t > limite ? "warn" : "ok", texto: `sincronizado ${desde(ultima, agora)}` };
}
