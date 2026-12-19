/**
 * Tipos da emissão de NFS-e pelo Sistema Nacional (Sefin Nacional / ADN).
 * Fonte: documentação técnica oficial em https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica
 * (Manual de Contribuintes – Emissor Público API, Anexo I – leiaute DPS/NFS-e, Anexo II – eventos, esquemas XSD).
 */

/** 1 = Produção; 2 = Produção restrita (homologação/testes) — campo tpAmb do leiaute. */
export type Ambiente = "1" | "2";

export const NOME_AMBIENTE: Record<Ambiente, string> = { "1": "Produção", "2": "Produção restrita (testes)" };

/**
 * Qual conjunto de esquemas usar. A produção restrita está no leiaute 1.02 (NT 009: grupos IBS/CBS, finNFSe e indDest
 * em infDPS, nova chave da NFS-e). A produção roda 1.01 e 1.02 em endereços paralelos; a Central usa o 1.01, no endereço
 * já conferido, até a troca para o 1.02 (endereço /v2) ser confirmada.
 */
export type Leiaute = "atual" | "rtc";
export const leiauteDo = (amb: Ambiente): Leiaute => (amb === "2" ? "rtc" : "atual");
/** Atributo versao da DPS e do pedido de evento (TVerNFSe do XSD de cada conjunto). */
export const VERSAO_LEIAUTE: Record<Leiaute, string> = { atual: "1.01", rtc: "1.02" };
export const versaoDo = (amb: Ambiente) => VERSAO_LEIAUTE[leiauteDo(amb)];

/** Dados fiscais do escritório (Configurações › Fiscal). Nada aqui é segredo; o certificado fica à parte. */
export type ConfigFiscal = {
  cnpj: string;
  razao_social: string;
  im: string;                 // inscrição municipal (informar se houver cadastro no CNC do município)
  municipio_ibge: string;     // cLocEmi e local da prestação
  municipio_nome: string;
  uf: string;
  op_simples: "1" | "2" | "3";          // opSimpNac: 1 não optante, 2 MEI, 3 ME/EPP
  reg_ap_trib_sn: "" | "1" | "2" | "3"; // regApTribSN (só ME/EPP)
  reg_esp_trib: string;                 // regEspTrib (0 = nenhum)
  c_trib_nac: string;         // código de tributação nacional (6 dígitos, item da LC 116 + subitem + desdobro)
  c_trib_mun: string;         // código de tributação municipal (3 dígitos), opcional
  c_nbs: string;              // código NBS (9 dígitos), opcional
  descricao_servico: string;  // xDescServ padrão
  aliquota_iss: string;       // pAliq em % ("" = não informar; a regra depende do convênio do município)
  tp_ret_issqn: "1" | "2" | "3";
  p_tot_trib_sn: string;      // pTotTribSN: % aproximado dos tributos no Simples (ME/EPP); "" = não informar
  ibscbs_cst: string;         // CST do IBS/CBS (3 dígitos) — tabela oficial "CST e cClassTrib"
  ibscbs_cclass: string;      // cClassTrib (6 dígitos)
  ibscbs_cindop: string;      // cIndOp (6 dígitos), Anexo C/VII
  ibscbs_indfinal: "" | "0" | "1";
  serie: string;              // série da DPS: 1 a 49999 = aplicativo próprio
  ambiente: Ambiente;
  emissao_auto: "nao" | "ao_baixar" | "ao_gerar"; // só coloca na fila "Notas para emitir"; nunca envia sozinho
  modelo_envio: string;       // mensagem para mandar a nota ao cliente
  fila_desde: string;         // competência (AAAA-MM) a partir da qual faturas entram na fila "Notas para emitir"
};

export const FISCAL_PADRAO: ConfigFiscal = {
  cnpj: "", razao_social: "", im: "", municipio_ibge: "", municipio_nome: "", uf: "",
  op_simples: "3", reg_ap_trib_sn: "1", reg_esp_trib: "0",
  c_trib_nac: "", c_trib_mun: "", c_nbs: "", descricao_servico: "Honorários de serviços contábeis referentes a {competencia}.",
  aliquota_iss: "", tp_ret_issqn: "1", p_tot_trib_sn: "",
  ibscbs_cst: "", ibscbs_cclass: "", ibscbs_cindop: "", ibscbs_indfinal: "",
  serie: "1", ambiente: "2", emissao_auto: "nao", fila_desde: "",
  modelo_envio: "Olá, {nome}! Segue a nota fiscal de serviço nº {numero} referente a {competencia}, no valor de {valor}.\n\nChave de acesso: {chave}\n\nQualquer dúvida, estou à disposição.",
};

export type Tomador = {
  documento: string; nome: string; email: string | null; telefone: string | null;
  cep: string | null; logradouro: string | null; numero: string | null; complemento: string | null;
  bairro: string | null; municipio_ibge: string | null;
};

/** Tudo o que entra numa DPS. Valores em centavos. */
export type DadosDps = {
  ambiente: Ambiente;
  leiaute: Leiaute;
  emissao: Date;             // dhEmi
  competencia: string;       // dCompet AAAA-MM-DD
  serie: string;
  numero: number;            // nDPS
  prestador: ConfigFiscal;
  tomador: Tomador;
  descricao: string;
  valorCentavos: number;
  verAplic: string;
};

export type ErroSefin = { codigo: string; descricao: string; complemento?: string };

export type RespostaEmissao =
  | { ok: true; chaveAcesso: string; numeroNfse: string | null; xmlNfse: string; idDps: string | null; alertas: ErroSefin[]; bruto: unknown }
  | { ok: false; status: number; erros: ErroSefin[]; bruto: unknown };

/**
 * Interface do provedor de NFS-e. A implementação concreta é SefinNacionalProvider; outro provedor
 * (ex.: sistema próprio de uma prefeitura) pode entrar no futuro sem mexer nas telas.
 */
export interface ProvedorNfse {
  emitir(dpsAssinada: string): Promise<RespostaEmissao>;
  consultar(chaveAcesso: string): Promise<{ ok: boolean; status: number; xmlNfse?: string; erros: ErroSefin[] }>;
  consultarDps(idDps: string): Promise<{ ok: boolean; status: number; chaveAcesso?: string; erros: ErroSefin[] }>;
  cancelar(chaveAcesso: string, pedidoAssinado: string): Promise<{ ok: boolean; status: number; xmlEvento?: string; erros: ErroSefin[] }>;
  consultarCancelamento(chaveAcesso: string): Promise<{ ok: boolean; status: number; xmlEvento?: string; erros: ErroSefin[] }>;
  baixarDanfse(chaveAcesso: string): Promise<{ ok: boolean; status: number; pdf?: Buffer; erros: ErroSefin[] }>;
}
