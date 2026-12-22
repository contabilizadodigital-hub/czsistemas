import type { DB } from "../db.ts";
import { transacao } from "../db.ts";
import { cifrar, decifrar } from "../nfse/certificado.ts";
import type { AuthenticationState, SignalDataSet, SignalDataTypeMap } from "@whiskeysockets/baileys";

/**
 * Sessão do WhatsApp (o que mantém o aparelho conectado) no banco, sempre criptografada (AES-256-GCM, mesma chave dos
 * certificados, que fica fora do banco). Nunca vai para o navegador nem para os logs. Vai junto no backup criptografado.
 */
type Lib = { BufferJSON: { replacer: (k: string, v: unknown) => unknown; reviver: (k: string, v: unknown) => unknown }; initAuthCreds: () => AuthenticationState["creds"];
  proto: { Message: { AppStateSyncKeyData: { fromObject: (o: Record<string, unknown>) => unknown } } } };

export function lerSessao(db: DB, id: string, reviver?: (k: string, v: unknown) => unknown): unknown {
  const r = db.prepare(`SELECT dados FROM wa_sessao WHERE id = ?`).get(id) as { dados: Uint8Array } | undefined;
  if (!r) return null;
  try { return JSON.parse(decifrar(Buffer.from(r.dados)).toString("utf8"), reviver); } catch { return null; } // outra chave: precisa conectar de novo
}
export function gravarSessao(db: DB, id: string, valor: unknown, replacer?: (k: string, v: unknown) => unknown) {
  if (valor === null || valor === undefined) db.prepare(`DELETE FROM wa_sessao WHERE id = ?`).run(id);
  else db.prepare(`INSERT INTO wa_sessao (id, dados) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET dados = excluded.dados`).run(id, cifrar(Buffer.from(JSON.stringify(valor, replacer), "utf8")));
}
export const apagarSessao = (db: DB) => db.exec(`DELETE FROM wa_sessao`);
export const temSessao = (db: DB) => Boolean(db.prepare(`SELECT 1 FROM wa_sessao WHERE id = 'creds'`).get());

/** Estado de autenticação no formato do Baileys (equivale ao useMultiFileAuthState, sem arquivos soltos). */
export function estadoDaSessao(db: DB, lib: Lib): { state: AuthenticationState; salvar: () => void } {
  const { BufferJSON, initAuthCreds, proto } = lib;
  const creds = (lerSessao(db, "creds", BufferJSON.reviver) as AuthenticationState["creds"] | null) ?? initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: <T extends keyof SignalDataTypeMap>(tipo: T, ids: string[]) => {
          const out: { [id: string]: SignalDataTypeMap[T] } = {};
          for (const id of ids) {
            let v = lerSessao(db, `${tipo}-${id}`, BufferJSON.reviver);
            if (tipo === "app-state-sync-key" && v) v = proto.Message.AppStateSyncKeyData.fromObject(v as Record<string, unknown>);
            if (v) out[id] = v as SignalDataTypeMap[T];
          }
          return out;
        },
        set: (dados: SignalDataSet) => transacao(db, () => {
          for (const [tipo, itens] of Object.entries(dados)) for (const [id, v] of Object.entries(itens ?? {})) gravarSessao(db, `${tipo}-${id}`, v, BufferJSON.replacer);
        }),
      },
    },
    salvar: () => gravarSessao(db, "creds", creds, BufferJSON.replacer),
  };
}
