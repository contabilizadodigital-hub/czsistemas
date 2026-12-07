/**
 * PDF de texto simples (A4, Helvetica), sem biblioteca externa. Usado para o contrato da proposta.
 * Aceita um Markdown simples: "# título", "## seção", "- item", "**negrito**" (o negrito é só removido) e parágrafos.
 * Codificação WinAnsi (cobre os acentos do português).
 */

const WINANSI: Record<string, number> = { "€": 0x80, "‚": 0x82, "„": 0x84, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "º": 0xba, "ª": 0xaa };

function codificar(t: string): Buffer {
  const out: number[] = [];
  for (const ch of t) {
    const c = ch.codePointAt(0)!;
    if (WINANSI[ch] !== undefined) out.push(WINANSI[ch]);
    else if (c >= 32 && c <= 126) out.push(c);
    else if (c >= 0xa0 && c <= 0xff) out.push(c);
    else out.push(0x3f); // "?"
  }
  // escapa ( ) \ para a string do PDF
  const esc: number[] = [];
  for (const b of out) { if (b === 0x28 || b === 0x29 || b === 0x5c) esc.push(0x5c); esc.push(b); }
  return Buffer.from(esc);
}

/** Largura aproximada (em unidades de 1/1000 do corpo) para quebrar as linhas sem estourar a margem. */
function largura(ch: string): number {
  if (" ".includes(ch)) return 278;
  if ("il.,:;'|!jtfIr()[]".includes(ch)) return 300;
  if ("mwMW".includes(ch)) return 860;
  if (/[A-ZÀ-Ý]/.test(ch)) return 680;
  if (/[0-9]/.test(ch)) return 556;
  return 540;
}

const A4 = { w: 595.28, h: 841.89 }, MARGEM = 56;

type Linha = { texto: string; corpo: number; negrito: boolean; antes: number };

function quebrar(texto: string, corpo: number, maxLarg: number, recuo = ""): string[] {
  const max = (maxLarg * 1000) / corpo;
  const palavras = texto.split(/\s+/).filter(Boolean);
  const linhas: string[] = [];
  let atual = "";
  const larg = (s: string) => [...s].reduce((t, c) => t + largura(c), 0);
  for (const p of palavras) {
    const tentativa = atual ? `${atual} ${p}` : p;
    if (larg(tentativa) <= max || !atual) atual = tentativa;
    else { linhas.push(atual); atual = recuo + p; }
  }
  if (atual) linhas.push(atual);
  return linhas.length ? linhas : [""];
}

function montarLinhas(md: string): Linha[] {
  const util = A4.w - 2 * MARGEM;
  const out: Linha[] = [];
  for (const bruta of md.replace(/\r/g, "").split("\n")) {
    const l = bruta.replace(/\*\*/g, "").trimEnd();
    if (!l.trim()) { out.push({ texto: "", corpo: 6, negrito: false, antes: 0 }); continue; }
    if (l.startsWith("# ")) { quebrar(l.slice(2), 16, util).forEach((t, i) => out.push({ texto: t, corpo: 16, negrito: true, antes: i ? 0 : 6 })); continue; }
    if (l.startsWith("## ")) { quebrar(l.slice(3), 12.5, util).forEach((t, i) => out.push({ texto: t, corpo: 12.5, negrito: true, antes: i ? 0 : 8 })); continue; }
    if (/^\s*[-*] /.test(l)) { quebrar(`• ${l.replace(/^\s*[-*] /, "")}`, 10.5, util, "   ").forEach((t) => out.push({ texto: t, corpo: 10.5, negrito: false, antes: 0 })); continue; }
    quebrar(l.trim(), 10.5, util).forEach((t) => out.push({ texto: t, corpo: 10.5, negrito: false, antes: 0 }));
  }
  return out;
}

/** Gera o PDF. `rodape` vai no pé de cada página (ex.: "Contrato · proposta 12"). */
export function pdfDeMarkdown(md: string, o: { titulo?: string; rodape?: string } = {}): Buffer {
  const linhas = montarLinhas(md);
  const paginas: Buffer[][] = [[]];
  let y = A4.h - MARGEM;
  for (const l of linhas) {
    const passo = l.corpo * 1.35 + l.antes;
    if (y - passo < MARGEM + 20) { paginas.push([]); y = A4.h - MARGEM; }
    y -= passo;
    if (l.texto) paginas.at(-1)!.push(Buffer.concat([Buffer.from(`BT /${l.negrito ? "F2" : "F1"} ${l.corpo} Tf ${MARGEM} ${y.toFixed(2)} Td (`), codificar(l.texto), Buffer.from(") Tj ET\n")]));
  }
  const total = paginas.length;
  const objs: Buffer[] = [];
  const add = (b: Buffer | string) => { objs.push(typeof b === "string" ? Buffer.from(b, "latin1") : b); return objs.length; };
  const catalogo = add(""), arvore = add("");
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids: number[] = [];
  paginas.forEach((p, i) => {
    const pe = o.rodape ? Buffer.concat([Buffer.from(`BT /F1 8 Tf ${MARGEM} 30 Td (`), codificar(`${o.rodape} · página ${i + 1} de ${total}`), Buffer.from(") Tj ET\n")]) : Buffer.alloc(0);
    const conteudo = Buffer.concat([...p, pe]);
    const c = add(Buffer.concat([Buffer.from(`<< /Length ${conteudo.length} >>\nstream\n`), conteudo, Buffer.from("\nendstream")]));
    kids.push(add(`<< /Type /Page /Parent ${arvore} 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`));
  });
  objs[catalogo - 1] = Buffer.from(`<< /Type /Catalog /Pages ${arvore} 0 R >>`);
  objs[arvore - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`);
  const info = o.titulo ? add(Buffer.concat([Buffer.from("<< /Title ("), codificar(o.titulo), Buffer.from(") /Producer (Central do Escritorio) >>")])) : 0;

  const partes: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [];
  let pos = partes[0].length;
  objs.forEach((b, i) => {
    offsets.push(pos);
    const bloco = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), b, Buffer.from("\nendobj\n")]);
    partes.push(bloco); pos += bloco.length;
  });
  const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o2) => `${String(o2).padStart(10, "0")} 00000 n \n`)].join("");
  partes.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalogo} 0 R${info ? ` /Info ${info} 0 R` : ""} >>\nstartxref\n${pos}\n%%EOF\n`));
  return Buffer.concat(partes);
}
