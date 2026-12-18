import zlib from "node:zlib";

/**
 * Leitor de .zip mínimo (só o que o pacote de atualização usa): arquivos "stored" (0) ou "deflate" (8),
 * sem senha e sem zip64. Confere o CRC de cada arquivo extraído. Sem biblioteca externa.
 */

export type EntradaZip = { nome: string; metodo: number; comprimido: number; tamanho: number; crc: number; offset: number; pasta: boolean };

const EOCD = 0x06054b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;

export function listarZip(buf: Buffer): EntradaZip[] {
  // fim do diretório central: nos últimos 22 + 65535 bytes (comentário)
  let fim = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === EOCD) { fim = i; break; }
  }
  if (fim < 0) throw new Error("O arquivo não é um .zip válido.");
  const total = buf.readUInt16LE(fim + 10);
  const tamDir = buf.readUInt32LE(fim + 12);
  let p = buf.readUInt32LE(fim + 16);
  if (total === 0xffff || p === 0xffffffff || tamDir === 0xffffffff) throw new Error("Zip muito grande (zip64) não é aceito.");
  if (p + tamDir > buf.length) throw new Error("O .zip está incompleto.");
  const out: EntradaZip[] = [];
  for (let i = 0; i < total; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CENTRAL) throw new Error("O .zip está corrompido.");
    const flags = buf.readUInt16LE(p + 8);
    const metodo = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const comprimido = buf.readUInt32LE(p + 20);
    const tamanho = buf.readUInt32LE(p + 24);
    const nLen = buf.readUInt16LE(p + 28), xLen = buf.readUInt16LE(p + 30), cLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    // bit 11 = nome em UTF-8; sem ele, o zip do Linux grava em UTF-8 também na prática
    const nome = buf.subarray(p + 46, p + 46 + nLen).toString(flags & 0x800 ? "utf8" : "utf8").replace(/\\/g, "/");
    if (flags & 1) throw new Error(`Arquivo com senha no .zip (${nome}).`);
    if (comprimido === 0xffffffff || tamanho === 0xffffffff || offset === 0xffffffff) throw new Error("Zip muito grande (zip64) não é aceito.");
    out.push({ nome, metodo, comprimido, tamanho, crc, offset, pasta: nome.endsWith("/") });
    p += 46 + nLen + xLen + cLen;
  }
  return out;
}

export function extrairEntrada(buf: Buffer, e: EntradaZip): Buffer {
  const o = e.offset;
  if (o + 30 > buf.length || buf.readUInt32LE(o) !== LOCAL) throw new Error(`O .zip está corrompido (${e.nome}).`);
  const ini = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
  const dados = buf.subarray(ini, ini + e.comprimido);
  if (dados.length !== e.comprimido) throw new Error(`O .zip está incompleto (${e.nome}).`);
  let saida: Buffer;
  if (e.metodo === 0) saida = Buffer.from(dados);
  else if (e.metodo === 8) saida = zlib.inflateRawSync(dados);
  else throw new Error(`Compressão não aceita no .zip (${e.nome}).`);
  if (saida.length !== e.tamanho || (zlib.crc32(saida) >>> 0) !== e.crc) throw new Error(`Arquivo danificado no .zip (${e.nome}).`);
  return saida;
}
