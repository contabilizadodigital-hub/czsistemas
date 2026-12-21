/**
 * Etapas e estados da emissão de NFS-e na tela. Só apresentação: a emissão continua em servico.ts,
 * e a nota só aparece como Autorizada depois da resposta da Sefin Nacional.
 */
export type EstadoEmissao = "rascunho" | "aguardando" | "pronta" | "processando" | "autorizada" | "rejeitada" | "sem_resposta";

export const ESTADO_EMISSAO: Record<EstadoEmissao, { rotulo: string; tom: "ok" | "warn" | "bad" | "info" | "inativo"; ajuda: string }> = {
  rascunho: { rotulo: "Rascunho", tom: "inativo", ajuda: "dados montados a partir da fatura; nada foi conferido" },
  aguardando: { rotulo: "Aguardando conferência", tom: "warn", ajuda: "falta algum dado ou você ainda não conferiu" },
  pronta: { rotulo: "Pronta", tom: "info", ajuda: "XML validado com o XSD oficial; espera o seu clique" },
  processando: { rotulo: "Processando", tom: "info", ajuda: "enviada à Sefin; o botão fica travado (sem segundo envio)" },
  autorizada: { rotulo: "Autorizada", tom: "ok", ajuda: "a Sefin devolveu a chave de acesso" },
  rejeitada: { rotulo: "Rejeitada", tom: "bad", ajuda: "veja o motivo, corrija e tente de novo com o mesmo número" },
  // não é um dos 6 estados da tela: só quando a Sefin não respondeu (a Central consulta antes de qualquer reenvio)
  sem_resposta: { rotulo: "Sem resposta", tom: "warn", ajuda: "a Sefin não respondeu; a Central consulta antes de reenviar, sem duplicar" },
};

export const ETAPAS_EMISSAO = ["Dados da fatura", "Tomador", "Serviço e tributos", "Conferir", "Transmitir"] as const;

export function estadoEmissao(s: { previa: boolean; pendencias: number; conferido: boolean; enviando: boolean; resultado: { ok: boolean; semResposta?: boolean } | null }): EstadoEmissao {
  if (s.resultado) return s.resultado.ok ? "autorizada" : s.resultado.semResposta ? "sem_resposta" : "rejeitada";
  if (s.enviando) return "processando";
  if (!s.previa) return "rascunho";
  if (s.pendencias > 0 || !s.conferido) return "aguardando";
  return "pronta";
}

/** Etapa atual (0 a 4) da régua; 5 = todas feitas (autorizada). */
export function etapaAtual(e: EstadoEmissao, problemaNoTomador: boolean): number {
  if (e === "rascunho") return 0;
  if (e === "aguardando") return problemaNoTomador ? 1 : 3;
  return e === "autorizada" ? 5 : 4;
}

/** Em Produção a transmissão só segue com a palavra EMITIR digitada; em teste não precisa. */
export const PALAVRA_PRODUCAO = "EMITIR";
export function confirmacaoValida(ambiente: string, texto: string | null | undefined): boolean {
  return ambiente !== "1" || (texto ?? "").trim().toUpperCase() === PALAVRA_PRODUCAO;
}
