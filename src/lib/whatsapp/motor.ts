import type { DB } from "../db.ts";
import type { MensagemLida } from "./mensagens.ts";

/** O que a Central precisa de uma ligação com o WhatsApp. O Baileys é uma implementação; nos testes entra uma falsa. */
export type ArquivoEnvio = { nome: string; mime: string; conteudo: Buffer };
export type Motor = {
  /** número da mensagem, gerado antes do envio (a confirmação volta por ele) */ novoId: () => string;
  /** endereço de um telefone no WhatsApp; null = o número não tem WhatsApp */ endereco: (telefone: string) => Promise<string | null>;
  enviar: (jid: string, m: { id: string; texto: string; arquivo: ArquivoEnvio | null }) => Promise<void>;
  /** desconecta o aparelho no WhatsApp (precisa de outro QR Code) */ sair: () => Promise<void>;
  /** só fecha a ligação */ fechar: () => void;
};
export type Eventos = {
  qr: (codigo: string) => void;
  aberto: (numero: string, nome: string | null) => void;
  fechado: (codigo: number | null) => void;
  mensagem: (m: MensagemLida, baixar: () => Promise<Buffer>) => Promise<void>;
  /** conversas antigas que o WhatsApp manda ao conectar: só guardar */ historico: (ms: MensagemLida[]) => void;
  /** de qual telefone é cada número oculto (@lid) */ lids: (pares: { lid: string; telefone: string }[]) => void;
  nomes: (l: { jid: string; nome: string }[]) => void;
  situacao: (waId: string, s: "enviada" | "entregue" | "lida" | "falhou") => void;
};
export type Fabrica = (db: DB, ev: Eventos) => Promise<Motor>;
