import crypto from "node:crypto";
import type { Fabrica } from "./motor.ts";

/** Ligação de mentira para testar as telas (WHATSAPP_SIMULADO=1): mostra um QR, "conecta" e não envia nada a ninguém. */
export const motorSimulado: Fabrica = async (_db, ev) => {
  const t = [setTimeout(() => ev.qr("simulado"), 200), setTimeout(() => ev.aberto("5527999990001", "Número de teste"), Number(process.env.WHATSAPP_SIMULADO_MS) || 6000)];
  return {
    novoId: () => `SIM${crypto.randomUUID()}`,
    endereco: async (tel) => (tel.endsWith("0000000") ? null : `${tel}@s.whatsapp.net`),
    enviar: async (_jid, m) => { setTimeout(() => ev.situacao(m.id, "entregue"), 1500); },
    sair: async () => { t.forEach(clearTimeout); },
    fechar: () => { t.forEach(clearTimeout); },
  };
};
