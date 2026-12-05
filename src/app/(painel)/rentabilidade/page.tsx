import { redirect } from "next/navigation";

/** Endereço antigo: a tela agora é uma aba de Análises. Mantém os filtros. */
export default async function Antigo({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = new URLSearchParams(Object.entries(await searchParams).filter((e): e is [string, string] => typeof e[1] === "string"));
  redirect(`/analises/rentabilidade${q.size ? `?${q}` : ""}`);
}
