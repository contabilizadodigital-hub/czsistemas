import fs from "node:fs";
import path from "node:path";
import { versaoDo, type Ambiente } from "./tipos.ts";

/**
 * Validação contra os esquemas XSD oficiais (pasta nfse-xsd/, copiados do portal da NFS-e sem alteração).
 * Usa o libxml2 compilado para WebAssembly (xmllint-wasm): funciona igual no Linux e no Windows, sem binário nativo.
 */

export const pastaXsd = (amb: Ambiente) =>
  path.join(process.env.NFSE_XSD_DIR || path.join(process.cwd(), "nfse-xsd"), amb === "1" ? "producao" : "producao-restrita");

const cache = new Map<string, { fileName: string; contents: string }[]>();

function arquivos(amb: Ambiente) {
  const dir = pastaXsd(amb);
  if (!cache.has(dir)) {
    cache.set(dir, fs.readdirSync(dir).filter((f) => f.endsWith(".xsd"))
      .map((f) => ({ fileName: f, contents: ajustarPadroes(fs.readFileSync(path.join(dir, f), "utf8").replace(/^\uFEFF/, "")) })));
  }
  return cache.get(dir)!;
}

/**
 * Na linguagem de expressões do XSD, "^" e "$" não são âncoras (o padrão inteiro já é ancorado); validadores
 * que seguem a norma (libxml2) os tratam como caracteres. O esquema oficial de produção tem
 * pattern="^0{0,4}\d{1,5}$" na série da DPS, o que recusaria qualquer série. Tiramos só essas âncoras, em memória;
 * os arquivos oficiais ficam como foram publicados.
 */
export function ajustarPadroes(xsd: string): string {
  return xsd.replace(/(<xs:pattern value=")\^([^"]*?)\$(")/g, "$1$2$3");
}

export type ResultadoXsd = { valido: boolean; erros: string[] };

/** raiz: "DPS" ou "pedRegEvento"; o arquivo é o da versão do ambiente (ex.: DPS_v1.02.xsd na produção restrita). */
export async function validarXsd(xml: string, amb: Ambiente, base: "DPS" | "pedRegEvento" = "DPS"): Promise<ResultadoXsd> {
  const { validateXML } = await import("xmllint-wasm");
  const raiz = `${base}_v${versaoDo(amb)}.xsd`;
  const todos = arquivos(amb);
  const principal = todos.find((a) => a.fileName === raiz);
  if (!principal) throw new Error(`Esquema ${raiz} não encontrado em ${pastaXsd(amb)}`);
  const r = await validateXML({
    xml: [{ fileName: "documento.xml", contents: xml }],
    schema: [principal],
    preload: todos.filter((a) => a !== principal),
  });
  return { valido: r.valid, erros: r.errors.map((e) => traduzirErroXsd(e.message ?? e.rawMessage ?? String(e))) };
}

/** Mensagens do libxml2 (em inglês) em português claro, com o nome do campo. */
export function traduzirErroXsd(msg: string): string {
  const campo = /Element '(?:\{[^}]*\})?([^']+)'/.exec(msg)?.[1];
  const onde = campo ? `Campo ${campo}: ` : "";
  if (/is not a valid value of the atomic type|is not accepted by the pattern|not an element of the set|is not facet-valid/.test(msg))
    return `${onde}valor fora do formato exigido pelo leiaute (${/'([^']*)' is not/.exec(msg)?.[1] ?? "valor"}).`;
  if (/This element is not expected\. Expected is/.test(msg)) {
    const esperado = /Expected is (?:one of )?\( ?([^)]+)\)/.exec(msg)?.[1]?.replace(/\{[^}]*\}/g, "");
    return `${onde}fora de ordem ou não esperado${esperado ? `; esperado: ${esperado.trim()}` : ""}.`;
  }
  if (/Missing child element/.test(msg)) {
    const falta = /Expected is (?:one of )?\( ?([^)]+)\)/.exec(msg)?.[1]?.replace(/\{[^}]*\}/g, "");
    return `${onde}falta o campo obrigatório ${falta?.trim() ?? ""}.`.replace(/ \./, ".");
  }
  if (/has a length of|length/.test(msg)) return `${onde}tamanho fora do permitido.`;
  return `${onde}${msg.replace(/^.*?Schemas validity error : /, "")}`;
}
