import { normalizarDocumento } from "../formatos.ts";
import { dataHoraBrasilia, esc, NS } from "./dps.ts";
import { versaoDo, type Ambiente } from "./tipos.ts";

/**
 * Pedido de Registro de Evento de cancelamento (e101101), conforme o Anexo II e o pedRegEvento do ambiente (v1.01 ou v1.02).
 * Id = "PRE" + chave de acesso (50, com letras na 1.02) + código do evento (6).
 */

export const MOTIVOS_CANCELAMENTO: Record<"1" | "2" | "9", string> = {
  "1": "Erro na emissão",
  "2": "Serviço não prestado",
  "9": "Outros",
};

export function montarPedidoCancelamento(o: {
  ambiente: Ambiente; chaveAcesso: string; cnpjAutor: string; motivo: "1" | "2" | "9"; descricao: string; quando: Date; verAplic: string;
}): { xml: string; id: string } {
  const id = `PRE${o.chaveAcesso}101101`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>` +
    `<pedRegEvento xmlns="${NS}" versao="${versaoDo(o.ambiente)}"><infPedReg Id="${id}">` +
    `<tpAmb>${o.ambiente}</tpAmb><verAplic>${esc(o.verAplic.slice(0, 20))}</verAplic><dhEvento>${dataHoraBrasilia(o.quando)}</dhEvento>` +
    `<CNPJAutor>${normalizarDocumento(o.cnpjAutor)}</CNPJAutor><chNFSe>${esc(o.chaveAcesso)}</chNFSe>` +
    `<e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>${o.motivo}</cMotivo><xMotivo>${esc(o.descricao.trim().slice(0, 255))}</xMotivo></e101101>` +
    `</infPedReg></pedRegEvento>`;
  return { xml, id };
}
