/** Nomes em português do registro de eventos das integrações (o código original fica na dica da célula). */
export const DIRECAO: Record<string, string> = { entrada: "Recebido", saida: "Enviado", sync: "Sincronização" };

const NOMES: Record<string, string> = {
  "cliente.upsert": "Cliente atualizado", "assinatura.upsert": "Assinatura atualizada", "assinatura.cancelada": "Assinatura cancelada",
  "fatura.upsert": "Fatura atualizada", "fatura.paga": "Fatura paga", "despesa.upsert": "Despesa atualizada", "despesa.paga": "Despesa paga",
  "arquivo.recebido": "Arquivo recebido", "api.fatura.baixa": "Baixa de fatura pela API", webhook: "Aviso recebido", sincronizacao: "Sincronização",
  manutencao: "Limpeza do registro", "links-respostas": "Respostas do site", "link-proposta": "Resposta de proposta", "link-nps": "Resposta de satisfação",
  "cz.recebidos": "Arquivos do portal", "inter.ambiente": "Inter: troca de ambiente", "inter.credenciais": "Inter: credenciais", "inter.testar": "Inter: teste de conexão",
  "inter.cobranca": "Inter: boleto com Pix", "inter.consulta": "Inter: consulta de pagamentos", "inter.saldo": "Inter: saldo",
  "nfe.ambiente": "NF-e: troca de ambiente", "nfe.distribuicao": "NF-e: busca na SEFAZ", "nfse.ambiente": "NFS-e: troca de ambiente", "nfse.certificado": "NFS-e: certificado",
  "nfse.testar": "NFS-e: teste de conexão", "nfse.emitir": "NFS-e: emissão", "nfse.cancelar": "NFS-e: cancelamento", "nfse.danfse": "NFS-e: PDF da nota",
};
export const nomeEvento = (tipo: string): string => NOMES[tipo] ?? tipo.replace(/[._-]+/g, " ").replace(/^./, (c) => c.toUpperCase());
