import type { DatabaseSync } from "node:sqlite";

/**
 * Migrações reversíveis do banco. Cada uma tem o que fazer para subir e para desfazer.
 * Rodam sozinhas ao abrir o banco (só as que ainda não rodaram), dentro de uma transação.
 * Para desfazer: npm run migracao -- desfazer <id>   (desfaz essa e todas as que vieram depois)
 *
 * Regra: nunca editar uma migração que já foi publicada; criar outra.
 */

type DB = DatabaseSync;

export type Migracao = { id: string; descricao: string; sobe: string[]; desce: string[] };

const coluna = (tabela: string, nome: string, tipo: string) => ({
  sobe: `ALTER TABLE ${tabela} ADD COLUMN ${nome} ${tipo}`,
  desce: `ALTER TABLE ${tabela} DROP COLUMN ${nome}`,
});

function colunas(tabela: string, lista: [string, string][]): Pick<Migracao, "sobe" | "desce"> {
  const cs = lista.map(([n, t]) => coluna(tabela, n, t));
  return { sobe: cs.map((c) => c.sobe), desce: cs.map((c) => c.desce).reverse() };
}

export const MIGRACOES_REVERSIVEIS: Migracao[] = [
  {
    id: "001-endereco-clientes",
    descricao: "Endereço do cliente (para a nota fiscal)",
    ...colunas("clientes", [
      ["cep", "TEXT"], ["logradouro", "TEXT"], ["numero", "TEXT"], ["complemento", "TEXT"],
      ["bairro", "TEXT"], ["municipio", "TEXT"], ["uf", "TEXT"], ["municipio_ibge", "TEXT"],
    ]),
  },
  {
    id: "002-nfse",
    descricao: "NFS-e: notas, numeração da DPS, certificado e descrição do serviço por cliente/assinatura",
    sobe: [
      `CREATE TABLE IF NOT EXISTS nfse_certificado (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        pfx_cifrado BLOB NOT NULL,
        senha_cifrada BLOB NOT NULL,
        titular TEXT, documento TEXT, valido_de TEXT, valido_ate TEXT, emissor TEXT,
        enviado_em TEXT NOT NULL DEFAULT (datetime('now')))`,
      `CREATE TABLE IF NOT EXISTS nfse_sequencia (
        ambiente TEXT NOT NULL, serie TEXT NOT NULL, proximo INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (ambiente, serie))`,
      `CREATE TABLE IF NOT EXISTS nfse_notas (
        id INTEGER PRIMARY KEY,
        fatura_id INTEGER NOT NULL REFERENCES faturas(id) ON DELETE CASCADE,
        cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
        ambiente TEXT NOT NULL CHECK (ambiente IN ('1','2')),
        serie TEXT NOT NULL,
        numero_dps INTEGER NOT NULL,
        id_dps TEXT NOT NULL,
        chave_acesso TEXT,
        numero_nfse TEXT,
        emitida_em TEXT,
        valor_centavos INTEGER NOT NULL,
        iss_centavos INTEGER,
        status TEXT NOT NULL DEFAULT 'preparada'
          CHECK (status IN ('preparada','emitindo','emitida','rejeitada','erro','cancelando','cancelada')),
        xml_enviado TEXT,
        xml_autorizado TEXT,
        xml_cancelamento TEXT,
        erros TEXT,
        motivo_cancelamento TEXT,
        pdf BLOB,
        criado_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (ambiente, serie, numero_dps))`,
      // uma nota "viva" por fatura e ambiente: impede emitir duas vezes
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_nfse_fatura_viva ON nfse_notas(fatura_id, ambiente)
        WHERE status IN ('preparada','emitindo','emitida','rejeitada','erro','cancelando')`,
      `CREATE INDEX IF NOT EXISTS idx_nfse_cliente ON nfse_notas(cliente_id)`,
      coluna("clientes", "descricao_nota", "TEXT").sobe,
      coluna("assinaturas", "descricao_nota", "TEXT").sobe,
    ],
    desce: [
      coluna("assinaturas", "descricao_nota", "TEXT").desce,
      coluna("clientes", "descricao_nota", "TEXT").desce,
      `DROP INDEX IF EXISTS idx_nfse_cliente`,
      `DROP INDEX IF EXISTS uq_nfse_fatura_viva`,
      `DROP TABLE IF EXISTS nfse_notas`,
      `DROP TABLE IF EXISTS nfse_sequencia`,
      `DROP TABLE IF EXISTS nfse_certificado`,
    ],
  },
  {
    id: "003-inter",
    descricao: "Banco Inter: credenciais (criptografadas) e cobranças (boleto com Pix) geradas por fatura",
    sobe: [
      `CREATE TABLE IF NOT EXISTS inter_credenciais (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        client_id TEXT NOT NULL,
        secret_cifrado BLOB NOT NULL,
        cert_cifrado BLOB NOT NULL,
        chave_cifrada BLOB NOT NULL,
        cert_titular TEXT, cert_valido_ate TEXT,
        enviado_em TEXT NOT NULL DEFAULT (datetime('now')))`,
      `CREATE TABLE IF NOT EXISTS inter_cobrancas (
        id INTEGER PRIMARY KEY,
        fatura_id INTEGER NOT NULL REFERENCES faturas(id) ON DELETE CASCADE,
        ambiente TEXT NOT NULL CHECK (ambiente IN ('sandbox','producao')),
        codigo_solicitacao TEXT NOT NULL UNIQUE,
        seu_numero TEXT NOT NULL,
        situacao TEXT NOT NULL DEFAULT 'EM_PROCESSAMENTO',
        valor_nominal_centavos INTEGER NOT NULL,
        valor_recebido_centavos INTEGER,
        origem_recebimento TEXT,
        data_situacao TEXT,
        linha_digitavel TEXT,
        pix_copia_e_cola TEXT,
        txid TEXT,
        motivo_cancelamento TEXT,
        criado_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        atualizado_em TEXT NOT NULL DEFAULT (datetime('now')))`,
      // uma cobrança "viva" por fatura e ambiente: impede gerar duas vezes
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_inter_fatura_viva ON inter_cobrancas(fatura_id, ambiente)
        WHERE situacao NOT IN ('CANCELADO','EXPIRADO','FALHA_EMISSAO')`,
    ],
    desce: [
      `DROP INDEX IF EXISTS uq_inter_fatura_viva`,
      `DROP TABLE IF EXISTS inter_cobrancas`,
      `DROP TABLE IF EXISTS inter_credenciais`,
    ],
  },
  {
    id: "004-projecao",
    descricao: "Projeção: lançamentos anuais/sazonais e saldo final do extrato importado",
    sobe: [
      `CREATE TABLE IF NOT EXISTS lancamentos_anuais (
        id INTEGER PRIMARY KEY,
        tipo TEXT NOT NULL CHECK (tipo IN ('receita','despesa')),
        descricao TEXT NOT NULL,
        categoria TEXT,
        mes INTEGER NOT NULL CHECK (mes BETWEEN 1 AND 12),
        valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0),
        ativo INTEGER NOT NULL DEFAULT 1,
        criado_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')))`,
      ...colunas("extrato_importacoes", [["saldo_centavos", "INTEGER"], ["saldo_data", "TEXT"]]).sobe,
    ],
    desce: [
      ...colunas("extrato_importacoes", [["saldo_centavos", "INTEGER"], ["saldo_data", "TEXT"]]).desce,
      `DROP TABLE IF EXISTS lancamentos_anuais`,
    ],
  },
  {
    id: "005-vencimentos",
    descricao: "Vencimentos: certificados, procurações, alvarás, licenças, certidões e contratos (cliente ou escritório)",
    sobe: [
      `CREATE TABLE IF NOT EXISTS vencimentos (
        id INTEGER PRIMARY KEY,
        cliente_id INTEGER REFERENCES clientes(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL CHECK (tipo IN ('certificado','procuracao','alvara','licenca','certidao','contrato','outro')),
        descricao TEXT NOT NULL,
        orgao TEXT,
        vence_em TEXT NOT NULL,
        observacao TEXT,
        ativo INTEGER NOT NULL DEFAULT 1,
        renovado_em TEXT, renovado_por TEXT,
        criado_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')))`,
      `CREATE INDEX IF NOT EXISTS idx_vencimentos_data ON vencimentos(vence_em)`,
    ],
    desce: [`DROP TABLE IF EXISTS vencimentos`],
  },
  {
    id: "006-vendas",
    descricao: "Vendas: tabela de serviços avulsos, orçamentos, onboarding de cliente novo e oportunidades dispensadas",
    sobe: [
      `CREATE TABLE IF NOT EXISTS servicos_precos (
        id INTEGER PRIMARY KEY,
        nome TEXT NOT NULL,
        valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0),
        ativo INTEGER NOT NULL DEFAULT 1,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')))`,
      `CREATE TABLE IF NOT EXISTS orcamentos (
        id INTEGER PRIMARY KEY,
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
        servico_id INTEGER REFERENCES servicos_precos(id) ON DELETE SET NULL,
        descricao TEXT NOT NULL,
        valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0),
        origem TEXT NOT NULL DEFAULT 'central' CHECK (origem IN ('central','zapflow','portal')),
        status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','aprovado','recusado')),
        fatura_id INTEGER REFERENCES faturas(id) ON DELETE SET NULL,
        observacao TEXT,
        criado_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        decidido_por TEXT, decidido_em TEXT)`,
      `CREATE TABLE IF NOT EXISTS onboarding_itens (
        id INTEGER PRIMARY KEY,
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
        item TEXT NOT NULL,
        ordem INTEGER NOT NULL DEFAULT 0,
        feito_em TEXT, feito_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (cliente_id, item))`,
      `CREATE TABLE IF NOT EXISTS oportunidades_dispensas (
        id INTEGER PRIMARY KEY,
        chave TEXT NOT NULL,
        ate TEXT NOT NULL,
        criado_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')))`,
      `CREATE INDEX IF NOT EXISTS idx_oport_disp ON oportunidades_dispensas(chave, ate)`,
    ],
    desce: [
      `DROP TABLE IF EXISTS oportunidades_dispensas`,
      `DROP TABLE IF EXISTS onboarding_itens`,
      `DROP TABLE IF EXISTS orcamentos`,
      `DROP TABLE IF EXISTS servicos_precos`,
    ],
  },
  {
    id: "007-propostas",
    descricao: "Propostas comerciais com aceite por link e contrato para assinatura eletrônica (ZapSign)",
    sobe: [
      `CREATE TABLE IF NOT EXISTS propostas (
        id INTEGER PRIMARY KEY,
        nome TEXT NOT NULL,
        documento TEXT, email TEXT, telefone TEXT, regime TEXT,
        sistema_id INTEGER NOT NULL REFERENCES sistemas(id),
        plano TEXT NOT NULL,
        valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0),
        ciclo TEXT NOT NULL DEFAULT 'mensal' CHECK (ciclo IN ('mensal','trimestral','anual')),
        dia_vencimento INTEGER NOT NULL DEFAULT 10 CHECK (dia_vencimento BETWEEN 1 AND 28),
        escopo TEXT,
        valida_ate TEXT NOT NULL,
        token_publico TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','aceita','recusada','cancelada','convertida')),
        aceita_em TEXT, aceite_nome TEXT, aceite_ip TEXT,
        contrato_provedor TEXT, contrato_ambiente TEXT CHECK (contrato_ambiente IN ('sandbox','producao')),
        contrato_token TEXT, contrato_link TEXT,
        contrato_status TEXT CHECK (contrato_status IN ('pendente','assinado','cancelado')),
        contrato_enviado_em TEXT, contrato_assinado_em TEXT, contrato_conferido_em TEXT,
        cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
        criado_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        atualizado_em TEXT NOT NULL DEFAULT (datetime('now')))`,
      `CREATE INDEX IF NOT EXISTS idx_propostas_status ON propostas(status)`,
      `CREATE TABLE IF NOT EXISTS assinatura_tokens (
        ambiente TEXT PRIMARY KEY CHECK (ambiente IN ('sandbox','producao')),
        provedor TEXT NOT NULL DEFAULT 'zapsign',
        token_cifrado BLOB NOT NULL,
        enviado_em TEXT NOT NULL DEFAULT (datetime('now')))`,
    ],
    desce: [
      `DROP TABLE IF EXISTS assinatura_tokens`,
      `DROP TABLE IF EXISTS propostas`,
    ],
  },
  {
    id: "008-nps",
    descricao: "Satisfação (NPS): uma pergunta por trimestre, preparada em lote e respondida por link",
    sobe: [
      `CREATE TABLE IF NOT EXISTS nps_pesquisas (
        id INTEGER PRIMARY KEY,
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
        trimestre TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE,
        criado_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        enviada_em TEXT, enviada_por TEXT, enviada_como TEXT CHECK (enviada_como IN ('zapflow','whatsapp')),
        nota INTEGER CHECK (nota BETWEEN 0 AND 10),
        comentario TEXT,
        respondida_em TEXT,
        resposta_por TEXT CHECK (resposta_por IN ('link','manual')),
        UNIQUE (cliente_id, trimestre))`,
      `CREATE INDEX IF NOT EXISTS idx_nps_trimestre ON nps_pesquisas(trimestre)`,
    ],
    desce: [`DROP TABLE IF EXISTS nps_pesquisas`],
  },
  {
    id: "009-proposta-lead",
    descricao: "Proposta feita a partir de um lead fechado no ZapFlow (sem redigitar os dados)",
    ...colunas("propostas", [["lead_zapflow", "TEXT"]]),
  },
  {
    id: "010-contrato-govbr",
    descricao: "Contrato assinado pelo gov.br (gratuito): PDF gerado, PDF assinado recebido pelo link e conferência do escritório",
    ...colunas("propostas", [
      ["contrato_pdf", "BLOB"], ["contrato_assinado_pdf", "BLOB"], ["contrato_recebido_em", "TEXT"],
      ["contrato_mesmo_documento", "INTEGER"], ["contrato_conferido_por", "TEXT"],
    ]),
  },
  {
    id: "011-links-site",
    descricao: "Links públicos pelo site do escritório: quando a proposta e a pesquisa foram publicadas no site",
    sobe: [...colunas("propostas", [["link_publicado_em", "TEXT"]]).sobe, ...colunas("nps_pesquisas", [["link_publicado_em", "TEXT"]]).sobe],
    desce: [...colunas("nps_pesquisas", [["link_publicado_em", "TEXT"]]).desce, ...colunas("propostas", [["link_publicado_em", "TEXT"]]).desce],
  },
  {
    id: "012-acesso",
    descricao: "Recuperação de acesso e verificação em duas etapas: códigos de uso único e segredo do autenticador (criptografado)",
    sobe: [
      ...colunas("usuarios", [["totp_cifrado", "BLOB"], ["totp_pendente", "BLOB"], ["totp_ativo_em", "TEXT"], ["totp_ultimo_passo", "INTEGER"]]).sobe,
      `CREATE TABLE IF NOT EXISTS codigos_recuperacao (
        id INTEGER PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        hash TEXT NOT NULL,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        usado_em TEXT)`,
      `CREATE INDEX IF NOT EXISTS idx_codigos_usuario ON codigos_recuperacao(usuario_id)`,
    ],
    desce: [
      `DROP TABLE IF EXISTS codigos_recuperacao`,
      ...colunas("usuarios", [["totp_cifrado", "BLOB"], ["totp_pendente", "BLOB"], ["totp_ativo_em", "TEXT"], ["totp_ultimo_passo", "INTEGER"]]).desce,
    ],
  },
  {
    id: "013-backups",
    descricao: "Histórico dos backups criptografados (automático, manual, antes de restaurar) e quando cada um foi testado",
    sobe: [
      `CREATE TABLE IF NOT EXISTS backups_log (
        id INTEGER PRIMARY KEY,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        motivo TEXT NOT NULL,
        ok INTEGER NOT NULL,
        arquivo TEXT,
        tamanho INTEGER,
        detalhe TEXT,
        testado_em TEXT)`,
    ],
    desce: [`DROP TABLE IF EXISTS backups_log`],
  },
  {
    id: "014-contrato-ajuda",
    descricao: "Contrato pelo gov.br: quando o cliente pediu ajuda para assinar (ou outro jeito) pelo link, e o motivo",
    ...colunas("propostas", [["contrato_ajuda_em", "TEXT"], ["contrato_ajuda_motivo", "TEXT"]]),
  },
  {
    id: "015-guias",
    descricao: "Guias de impostos enviadas em PDF: o que a Central leu, o que foi conferido e a obrigação ligada",
    sobe: [
      `CREATE TABLE IF NOT EXISTS guias (
        id INTEGER PRIMARY KEY,
        cliente_id INTEGER REFERENCES clientes(id) ON DELETE CASCADE,
        obrigacao_id INTEGER REFERENCES obrigacoes(id) ON DELETE SET NULL,
        tipo TEXT,
        competencia TEXT,
        valor_centavos INTEGER,
        vencimento TEXT,
        linha_digitavel TEXT,
        pix TEXT,
        arquivo_nome TEXT NOT NULL,
        pdf BLOB NOT NULL,
        sha256 TEXT NOT NULL UNIQUE,
        avisos TEXT,
        status TEXT NOT NULL DEFAULT 'conferir' CHECK (status IN ('conferir','confirmada')),
        criado_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        confirmada_por TEXT,
        confirmada_em TEXT)`,
      `CREATE INDEX IF NOT EXISTS idx_guias_status ON guias(status, vencimento)`,
      `CREATE INDEX IF NOT EXISTS idx_guias_obrigacao ON guias(obrigacao_id)`,
    ],
    desce: [`DROP TABLE IF EXISTS guias`],
  },
  {
    id: "016-governo",
    descricao: "Obrigações › Governo: quais caixas postais conferir por cliente, a última conferência e as mensagens registradas",
    sobe: [
      `CREATE TABLE IF NOT EXISTS governo_caixas (
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
        orgao TEXT NOT NULL CHECK (orgao IN ('ecac','dte_es','prefeitura')),
        ultima_conferencia TEXT,
        ultima_por TEXT,
        PRIMARY KEY (cliente_id, orgao))`,
      `CREATE TABLE IF NOT EXISTS governo_mensagens (
        id INTEGER PRIMARY KEY,
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
        orgao TEXT NOT NULL CHECK (orgao IN ('ecac','dte_es','prefeitura')),
        assunto TEXT NOT NULL,
        recebida_em TEXT NOT NULL,
        prazo TEXT,
        observacao TEXT,
        anexo_nome TEXT,
        anexo_tipo TEXT,
        anexo BLOB,
        status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','resolvida')),
        criado_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        resolvida_por TEXT,
        resolvida_em TEXT)`,
      `CREATE INDEX IF NOT EXISTS idx_governo_mensagens_status ON governo_mensagens(status, prazo)`,
    ],
    desce: [`DROP TABLE IF EXISTS governo_mensagens`, `DROP TABLE IF EXISTS governo_caixas`],
  },
  {
    id: "017-certidoes",
    descricao: "Certidões e situação fiscal por upload: PDF, o que foi lido e o vencimento criado",
    sobe: [
      `CREATE TABLE IF NOT EXISTS certidoes (
        id INTEGER PRIMARY KEY,
        cliente_id INTEGER REFERENCES clientes(id) ON DELETE CASCADE,
        tipo TEXT,
        situacao TEXT,
        emitida_em TEXT,
        validade TEXT,
        arquivo_nome TEXT NOT NULL,
        pdf BLOB NOT NULL,
        sha256 TEXT NOT NULL UNIQUE,
        avisos TEXT,
        status TEXT NOT NULL DEFAULT 'conferir' CHECK (status IN ('conferir','salva')),
        vencimento_id INTEGER REFERENCES vencimentos(id) ON DELETE SET NULL,
        criado_por TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        salva_por TEXT,
        salva_em TEXT)`,
      `CREATE INDEX IF NOT EXISTS idx_certidoes_status ON certidoes(status)`,
    ],
    desce: [`DROP TABLE IF EXISTS certidoes`],
  },
  {
    id: "018-fechamento",
    descricao: "Fechamento e Cz: obrigação pronta/entregue com recibo, etapas lançado/apurado e envio das guias",
    sobe: [
      `CREATE TABLE IF NOT EXISTS obrigacoes_entregas (
        obrigacao_id INTEGER PRIMARY KEY REFERENCES obrigacoes(id) ON DELETE CASCADE,
        situacao TEXT NOT NULL CHECK (situacao IN ('pronta','entregue')),
        arquivo TEXT,
        pronta_em TEXT,
        recibo TEXT,
        recibo_nome TEXT,
        recibo_pdf BLOB,
        entregue_em TEXT,
        origem TEXT NOT NULL DEFAULT 'cz',
        atualizado_em TEXT NOT NULL DEFAULT (datetime('now')))`,
      `CREATE TABLE IF NOT EXISTS fechamento_etapas (
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
        competencia TEXT NOT NULL,
        etapa TEXT NOT NULL CHECK (etapa IN ('lancado','apurado')),
        em TEXT NOT NULL,
        origem TEXT NOT NULL DEFAULT 'cz' CHECK (origem IN ('cz','manual')),
        por TEXT,
        PRIMARY KEY (cliente_id, competencia, etapa))`,
      `CREATE TABLE IF NOT EXISTS guias_envios (
        id INTEGER PRIMARY KEY,
        guia_id INTEGER NOT NULL REFERENCES guias(id) ON DELETE CASCADE,
        canal TEXT NOT NULL CHECK (canal IN ('zapflow','manual')),
        por TEXT,
        em TEXT NOT NULL DEFAULT (datetime('now')))`,
      `CREATE INDEX IF NOT EXISTS idx_guias_envios ON guias_envios(guia_id)`,
    ],
    desce: [`DROP TABLE IF EXISTS guias_envios`, `DROP TABLE IF EXISTS fechamento_etapas`, `DROP TABLE IF EXISTS obrigacoes_entregas`],
  },
  {
    id: "019-arquivos-recebidos",
    descricao: "Arquivos recebidos pelo WhatsApp (ZapFlow) e pelo Portal: fila para conferir e confirmar em lote",
    sobe: [
      `CREATE TABLE IF NOT EXISTS arquivos_recebidos (
        id INTEGER PRIMARY KEY,
        origem TEXT NOT NULL CHECK (origem IN ('zapflow','portal')),
        externo_id TEXT,
        cliente_id INTEGER REFERENCES clientes(id) ON DELETE CASCADE,
        tipo TEXT CHECK (tipo IN ('nota','extrato','folha','guia','outro')),
        item_id INTEGER REFERENCES documentos_itens(id) ON DELETE SET NULL,
        nome TEXT NOT NULL,
        mime TEXT NOT NULL,
        conteudo BLOB NOT NULL,
        sha256 TEXT NOT NULL UNIQUE,
        telefone TEXT,
        documento TEXT,
        legenda TEXT,
        recebido_em TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'conferir' CHECK (status IN ('conferir','confirmado')),
        guia_id INTEGER REFERENCES guias(id) ON DELETE SET NULL,
        confirmado_por TEXT,
        confirmado_em TEXT,
        enviado_cz_em TEXT)`,
      `CREATE INDEX IF NOT EXISTS idx_arquivos_recebidos_status ON arquivos_recebidos(status)`,
    ],
    desce: [`DROP TABLE IF EXISTS arquivos_recebidos`],
  },
  {
    id: "020-nfe-distribuicao",
    descricao: "Certificado A1 dos clientes (criptografado) e NF-e baixadas da SEFAZ (Distribuição DF-e)",
    sobe: [
      `CREATE TABLE IF NOT EXISTS clientes_certificados (
        cliente_id INTEGER PRIMARY KEY REFERENCES clientes(id) ON DELETE CASCADE,
        pfx_cifrado BLOB NOT NULL,
        senha_cifrada BLOB NOT NULL,
        titular TEXT NOT NULL,
        documento TEXT,
        valido_de TEXT NOT NULL,
        valido_ate TEXT NOT NULL,
        emissor TEXT,
        enviado_em TEXT NOT NULL DEFAULT (datetime('now')),
        enviado_por TEXT)`,
      `CREATE TABLE IF NOT EXISTS nfe_dist_estado (
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
        ambiente TEXT NOT NULL CHECK (ambiente IN ('1','2')),
        ult_nsu TEXT NOT NULL DEFAULT '000000000000000',
        max_nsu TEXT,
        consultado_em TEXT,
        espera_ate TEXT,
        cstat TEXT,
        motivo TEXT,
        PRIMARY KEY (cliente_id, ambiente))`,
      `CREATE TABLE IF NOT EXISTS nfe_recebidas (
        id INTEGER PRIMARY KEY,
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
        ambiente TEXT NOT NULL CHECK (ambiente IN ('1','2')),
        nsu TEXT NOT NULL,
        schema_xml TEXT NOT NULL,
        tipo TEXT NOT NULL CHECK (tipo IN ('resumo','completa','evento','outro')),
        chave TEXT,
        direcao TEXT CHECK (direcao IN ('emitida','recebida')),
        emitente_doc TEXT,
        emitente_nome TEXT,
        emitida_em TEXT,
        valor_centavos INTEGER,
        situacao TEXT,
        xml TEXT NOT NULL,
        baixada_em TEXT NOT NULL DEFAULT (datetime('now')),
        enviado_cz_em TEXT,
        UNIQUE (cliente_id, ambiente, nsu))`,
      `CREATE INDEX IF NOT EXISTS idx_nfe_recebidas_chave ON nfe_recebidas(chave)`,
    ],
    desce: [`DROP TABLE IF EXISTS nfe_recebidas`, `DROP TABLE IF EXISTS nfe_dist_estado`, `DROP TABLE IF EXISTS clientes_certificados`],
  },
  {
    id: "021-portal-cliente",
    descricao: "Portal do cliente pelo site: link de cada cliente, guias publicadas e pagas, avisos de vencimento, documentos da empresa e resumo do mês do Cz",
    sobe: [
      `CREATE TABLE IF NOT EXISTS portal_clientes (
        cliente_id INTEGER PRIMARY KEY REFERENCES clientes(id) ON DELETE CASCADE,
        token TEXT NOT NULL UNIQUE,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        publicado_em TEXT)`,
      `CREATE TABLE IF NOT EXISTS guias_portal (
        guia_id INTEGER PRIMARY KEY REFERENCES guias(id) ON DELETE CASCADE,
        publicada_em TEXT,
        publicada_por TEXT,
        paga_em TEXT,
        paga_por TEXT,
        aviso_em TEXT)`,
      `CREATE TABLE IF NOT EXISTS empresa_documentos (
        id INTEGER PRIMARY KEY,
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL CHECK (tipo IN ('contrato_social','cartao_cnpj','alvara','outro')),
        nome TEXT NOT NULL,
        mime TEXT NOT NULL,
        conteudo BLOB NOT NULL,
        validade TEXT,
        enviado_em TEXT NOT NULL DEFAULT (datetime('now')),
        enviado_por TEXT)`,
      `CREATE INDEX IF NOT EXISTS idx_empresa_documentos ON empresa_documentos(cliente_id)`,
      `CREATE TABLE IF NOT EXISTS cz_resumos (
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
        competencia TEXT NOT NULL,
        faturamento_centavos INTEGER,
        impostos_centavos INTEGER,
        lucro_centavos INTEGER,
        recebido_em TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (cliente_id, competencia))`,
    ],
    desce: [`DROP TABLE IF EXISTS cz_resumos`, `DROP TABLE IF EXISTS empresa_documentos`, `DROP TABLE IF EXISTS guias_portal`, `DROP TABLE IF EXISTS portal_clientes`],
  },
  {
    id: "022-pedidos-whatsapp",
    descricao: "Autoatendimento em modo sugestão: pedidos padrão que chegam pelo WhatsApp (ZapFlow) e a resposta sugerida, que você aprova",
    sobe: [
      `CREATE TABLE IF NOT EXISTS pedidos_whatsapp (
        id INTEGER PRIMARY KEY,
        externo_id TEXT NOT NULL UNIQUE,
        cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
        contato_nome TEXT,
        telefone TEXT,
        documento TEXT,
        texto TEXT NOT NULL,
        intencao TEXT NOT NULL CHECK (intencao IN ('boleto','guia','documentos','certidao','informe')),
        status TEXT NOT NULL DEFAULT 'sugerido' CHECK (status IN ('sugerido','enviado','descartado')),
        recebido_em TEXT NOT NULL,
        resolvido_em TEXT,
        resolvido_por TEXT)`,
      `CREATE INDEX IF NOT EXISTS idx_pedidos_whatsapp_status ON pedidos_whatsapp(status)`,
    ],
    desce: [`DROP TABLE IF EXISTS pedidos_whatsapp`],
  },
  {
    id: "023-status-de-origem",
    descricao: "Status como veio do sistema de origem (pendente, paga, cancelada, estornada, dispensada, sem informação) e "
      + "correção das despesas do Portal marcadas como pagas só porque o mês já tinha passado (valores antigos guardados para desfazer)",
    sobe: [
      coluna("faturas", "status_origem", "TEXT").sobe,
      coluna("despesas", "status_origem", "TEXT").sobe,
      `CREATE TABLE IF NOT EXISTS correcao_023_despesas (despesa_id INTEGER PRIMARY KEY, status TEXT NOT NULL, pago_em TEXT)`,
      // O Portal (central.php antigo) mandava "paga" com pago_em = 1º dia da competência para toda despesa do mês atual ou passado.
      // Só essas voltam para "a pagar": as que têm outra data de pagamento (baixa manual ou conciliação) ficam como estão.
      `INSERT OR IGNORE INTO correcao_023_despesas (despesa_id, status, pago_em)
        SELECT d.id, d.status, d.pago_em FROM despesas d JOIN sistemas s ON s.id = d.sistema_id
        WHERE s.slug = 'portal' AND d.externo_id LIKE 'd%' AND d.status = 'paga' AND d.pago_em = d.competencia || '-01'
          AND NOT EXISTS (SELECT 1 FROM extrato_lancamentos l WHERE l.despesa_id = d.id)`,
      `UPDATE despesas SET status = 'a_pagar', pago_em = NULL, status_origem = 'sem_informacao'
        WHERE id IN (SELECT despesa_id FROM correcao_023_despesas)`,
    ],
    desce: [
      `UPDATE despesas SET status = (SELECT c.status FROM correcao_023_despesas c WHERE c.despesa_id = despesas.id),
                           pago_em = (SELECT c.pago_em FROM correcao_023_despesas c WHERE c.despesa_id = despesas.id)
        WHERE id IN (SELECT despesa_id FROM correcao_023_despesas)`,
      `DROP TABLE IF EXISTS correcao_023_despesas`,
      coluna("despesas", "status_origem", "TEXT").desce,
      coluna("faturas", "status_origem", "TEXT").desce,
    ],
  },
  {
    id: "024-marketing-postagens",
    descricao: "Guia de marketing: marca as postagens e artigos que você já publicou (só a marca; nada é publicado pela Central)",
    sobe: [`CREATE TABLE IF NOT EXISTS marketing_postagens (
  chave TEXT PRIMARY KEY, canal TEXT NOT NULL, titulo TEXT NOT NULL, postado_em TEXT NOT NULL DEFAULT (datetime('now')))`],
    desce: [`DROP TABLE IF EXISTS marketing_postagens`],
  },
  {
    id: "025-contratos",
    descricao: "Contrato de cada assinatura: data de assinatura, vigência (meses), renovação automática e a proposta de origem. "
      + "Contratos de propostas já convertidas recebem a data do aceite/assinatura",
    sobe: [
      ...colunas("assinaturas", [["contrato_data", "TEXT"], ["vigencia_meses", "INTEGER"], ["renova_auto", "INTEGER NOT NULL DEFAULT 1"], ["proposta_id", "INTEGER"]]).sobe,
      `UPDATE assinaturas SET proposta_id = (SELECT p.id FROM propostas p WHERE p.cliente_id = assinaturas.cliente_id AND p.status = 'convertida'
          AND p.plano = assinaturas.plano AND p.valor_centavos = assinaturas.valor_centavos ORDER BY p.id DESC LIMIT 1),
        contrato_data = (SELECT date(COALESCE(p.contrato_assinado_em, p.aceita_em)) FROM propostas p WHERE p.cliente_id = assinaturas.cliente_id AND p.status = 'convertida'
          AND p.plano = assinaturas.plano AND p.valor_centavos = assinaturas.valor_centavos ORDER BY p.id DESC LIMIT 1)
        WHERE contrato_data IS NULL`,
    ],
    desce: colunas("assinaturas", [["contrato_data", "TEXT"], ["vigencia_meses", "INTEGER"], ["renova_auto", "INTEGER NOT NULL DEFAULT 1"], ["proposta_id", "INTEGER"]]).desce,
  },
  {
    id: "026-ajuste-prazos",
    descricao: "O que fazer quando o prazo de uma obrigação cai em dia não útil (mantém, antecipa, próximo ou n-ésimo dia útil). Começa em 'mantém', como já era",
    ...colunas("obrigacoes_tipos", [["ajuste", "TEXT NOT NULL DEFAULT 'nenhum'"]]),
  },
  {
    id: "027-whatsapp",
    descricao: "WhatsApp próprio da Central: conexão, sessão criptografada, contatos e mensagens",
    sobe: [
      `CREATE TABLE IF NOT EXISTS wa_conexao (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        ligada INTEGER NOT NULL DEFAULT 0,
        numero TEXT,
        nome TEXT,
        conectado_em TEXT)`,
      `CREATE TABLE IF NOT EXISTS wa_sessao (id TEXT PRIMARY KEY, dados BLOB NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS wa_contatos (
        id INTEGER PRIMARY KEY,
        chave TEXT NOT NULL UNIQUE,
        telefone TEXT,
        jid TEXT,
        lid TEXT,
        nome TEXT,
        tipo TEXT NOT NULL DEFAULT 'desconhecido' CHECK (tipo IN ('desconhecido','novo','cliente','ignorado')),
        cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
        etapa TEXT NOT NULL DEFAULT 'novo' CHECK (etapa IN ('novo','conversa','proposta','fechado','perdido')),
        origem TEXT,
        interesse TEXT,
        espera_desde TEXT,
        nao_lidas INTEGER NOT NULL DEFAULT 0,
        ultima_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')))`,
      `CREATE INDEX IF NOT EXISTS idx_wa_contatos_ultima ON wa_contatos(ultima_em)`,
      `CREATE INDEX IF NOT EXISTS idx_wa_contatos_lid ON wa_contatos(lid)`,
      `CREATE TABLE IF NOT EXISTS wa_mensagens (
        id INTEGER PRIMARY KEY,
        contato_id INTEGER NOT NULL REFERENCES wa_contatos(id) ON DELETE CASCADE,
        wa_id TEXT UNIQUE,
        chave TEXT UNIQUE,
        de TEXT NOT NULL CHECK (de IN ('contato','escritorio')),
        tipo TEXT NOT NULL DEFAULT 'texto' CHECK (tipo IN ('texto','imagem','audio','arquivo','outro')),
        texto TEXT NOT NULL DEFAULT '',
        arquivo_nome TEXT,
        mime TEXT,
        tamanho INTEGER,
        segundos INTEGER,
        conteudo BLOB,
        arquivo_id INTEGER REFERENCES arquivos_recebidos(id) ON DELETE SET NULL,
        situacao TEXT NOT NULL DEFAULT 'recebida' CHECK (situacao IN ('recebida','enviando','enviada','entregue','lida','falhou')),
        erro TEXT,
        por TEXT,
        em TEXT NOT NULL)`,
      `CREATE INDEX IF NOT EXISTS idx_wa_mensagens_contato ON wa_mensagens(contato_id, em)`,
    ],
    desce: [`DROP TABLE IF EXISTS wa_mensagens`, `DROP TABLE IF EXISTS wa_contatos`, `DROP TABLE IF EXISTS wa_sessao`, `DROP TABLE IF EXISTS wa_conexao`],
  },
  (() => {
    const c = colunas("wa_contatos", [["valor_centavos", "INTEGER NOT NULL DEFAULT 0"], ["email", "TEXT"], ["documento", "TEXT"], ["cidade", "TEXT"], ["anotacoes", "TEXT"],
      ["origem_canal", "TEXT"], ["origem_fonte", "TEXT"], ["origem_meio", "TEXT"], ["origem_campanha", "TEXT"], ["fechado_em", "TEXT"], ["zapflow_id", "TEXT"]]);
    const m = colunas("wa_mensagens", [["historico", "INTEGER NOT NULL DEFAULT 0"]]);
    // o texto que a pessoa escreveu num pedido e não saiu (WhatsApp desconectado) não se perde
    const p = colunas("pedidos_whatsapp", [["resposta", "TEXT"]]);
    return {
      id: "028-whatsapp-unico",
      descricao: "WhatsApp da Central no lugar do ZapFlow: dados do contato no funil, números ocultos (@lid) e a importação única do que estava lá",
      sobe: [...c.sobe, ...m.sobe, ...p.sobe,
        `CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_contatos_zapflow ON wa_contatos(zapflow_id)`,
        // o WhatsApp esconde o número de contas novas: guarda qual telefone é de qual "@lid"
        `CREATE TABLE IF NOT EXISTS wa_lids (lid TEXT PRIMARY KEY, telefone TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS wa_importacao (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          feita_em TEXT NOT NULL,
          resumo TEXT NOT NULL,
          vista INTEGER NOT NULL DEFAULT 0)`],
      desce: [`DROP TABLE IF EXISTS wa_importacao`, `DROP TABLE IF EXISTS wa_lids`, `DROP INDEX IF EXISTS uq_wa_contatos_zapflow`, ...p.desce, ...m.desce, ...c.desce],
    };
  })(),
  {
    id: "029-despesas-portal",
    descricao: "Despesas do Portal que o site voltou a marcar como pagas sem registro de pagamento, depois da correção 023 "
      + "(voltam para a pagar; as conciliadas recuperam a data do extrato; valores antigos guardados para desfazer)",
    sobe: [
      `CREATE TABLE IF NOT EXISTS correcao_029_despesas (despesa_id INTEGER PRIMARY KEY, status TEXT NOT NULL, pago_em TEXT, status_origem TEXT)`,
      `INSERT OR IGNORE INTO correcao_029_despesas (despesa_id, status, pago_em, status_origem)
        SELECT d.id, d.status, d.pago_em, d.status_origem FROM despesas d JOIN sistemas s ON s.id = d.sistema_id
        WHERE s.slug = 'portal' AND d.externo_id LIKE 'd%' AND d.status = 'paga' AND d.status_origem = 'paga' AND d.pago_em = d.competencia || '-01'`,
      `UPDATE despesas SET status_origem = 'sem_informacao',
          pago_em = (SELECT MAX(l.data) FROM extrato_lancamentos l WHERE l.despesa_id = despesas.id AND l.situacao = 'conciliado'),
          status = CASE WHEN EXISTS (SELECT 1 FROM extrato_lancamentos l WHERE l.despesa_id = despesas.id AND l.situacao = 'conciliado') THEN 'paga' ELSE 'a_pagar' END
        WHERE id IN (SELECT despesa_id FROM correcao_029_despesas)`,
    ],
    desce: [
      `UPDATE despesas SET status = (SELECT c.status FROM correcao_029_despesas c WHERE c.despesa_id = despesas.id),
                           pago_em = (SELECT c.pago_em FROM correcao_029_despesas c WHERE c.despesa_id = despesas.id),
                           status_origem = (SELECT c.status_origem FROM correcao_029_despesas c WHERE c.despesa_id = despesas.id)
        WHERE id IN (SELECT despesa_id FROM correcao_029_despesas)`,
      `DROP TABLE IF EXISTS correcao_029_despesas`,
    ],
  },
  {
    id: "030-despesas-portal-pagas",
    descricao: "O escritório só lança no Portal despesa já paga: as que as correções 023 e 029 deixaram a pagar voltam a ficar pagas, "
      + "sem data (o site não registra a data; valores antigos guardados para desfazer)",
    sobe: [
      `CREATE TABLE IF NOT EXISTS correcao_030_despesas (despesa_id INTEGER PRIMARY KEY, status TEXT NOT NULL, pago_em TEXT, status_origem TEXT)`,
      `INSERT OR IGNORE INTO correcao_030_despesas (despesa_id, status, pago_em, status_origem)
        SELECT d.id, d.status, d.pago_em, d.status_origem FROM despesas d JOIN sistemas s ON s.id = d.sistema_id
        WHERE s.slug = 'portal' AND d.externo_id LIKE 'd%' AND d.status = 'a_pagar' AND d.status_origem = 'sem_informacao'
          AND d.competencia <= strftime('%Y-%m', 'now', '-3 hours')`,
      `UPDATE despesas SET status = 'paga', pago_em = NULL, status_origem = 'paga' WHERE id IN (SELECT despesa_id FROM correcao_030_despesas)`,
    ],
    desce: [
      `UPDATE despesas SET status = (SELECT c.status FROM correcao_030_despesas c WHERE c.despesa_id = despesas.id),
                           pago_em = (SELECT c.pago_em FROM correcao_030_despesas c WHERE c.despesa_id = despesas.id),
                           status_origem = (SELECT c.status_origem FROM correcao_030_despesas c WHERE c.despesa_id = despesas.id)
        WHERE id IN (SELECT despesa_id FROM correcao_030_despesas)`,
      `DROP TABLE IF EXISTS correcao_030_despesas`,
    ],
  },
  {
    id: "031-visitas-do-site",
    descricao: "Visitas do site: totais por dia, o que já foi lido e as listas de cada período (só tabelas novas)",
    sobe: [
      `CREATE TABLE IF NOT EXISTS visitas_dia (
        dia TEXT PRIMARY KEY, views INTEGER NOT NULL DEFAULT 0, entradas INTEGER NOT NULL DEFAULT 0, whatsapp INTEGER NOT NULL DEFAULT 0,
        telefone INTEGER NOT NULL DEFAULT 0, contratar INTEGER NOT NULL DEFAULT 0, calculadora INTEGER NOT NULL DEFAULT 0)`,
      `CREATE TABLE IF NOT EXISTS visitas_estado (
        id INTEGER PRIMARY KEY CHECK (id = 1), desde TEXT, de TEXT, ate TEXT, buscado_em TEXT, erro TEXT)`,
      `CREATE TABLE IF NOT EXISTS visitas_periodo (
        periodo TEXT PRIMARY KEY, de TEXT NOT NULL, ate TEXT NOT NULL, json TEXT NOT NULL, buscado_em TEXT NOT NULL)`,
    ],
    desce: [`DROP TABLE IF EXISTS visitas_periodo`, `DROP TABLE IF EXISTS visitas_estado`, `DROP TABLE IF EXISTS visitas_dia`],
  },
];

function existeColuna(db: DB, sql: string): boolean {
  const m = /ALTER TABLE (\w+) ADD COLUMN (\w+)/i.exec(sql);
  if (!m) return false;
  return (db.prepare(`PRAGMA table_info(${m[1]})`).all() as { name: string }[]).some((c) => c.name === m[2]);
}

export function aplicarMigracoes(db: DB, lista: Migracao[] = MIGRACOES_REVERSIVEIS) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migracoes (id TEXT PRIMARY KEY, descricao TEXT, aplicada_em TEXT NOT NULL DEFAULT (datetime('now')))`);
  const feitas = new Set((db.prepare(`SELECT id FROM schema_migracoes`).all() as { id: string }[]).map((r) => r.id));
  for (const m of lista) {
    if (feitas.has(m.id)) continue;
    db.exec("BEGIN");
    try {
      for (const sql of m.sobe) if (!existeColuna(db, sql)) db.exec(sql);
      db.prepare(`INSERT INTO schema_migracoes (id, descricao) VALUES (?, ?)`).run(m.id, m.descricao);
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  }
}

/** Desfaz a migração `id` e todas as posteriores (da mais nova para a mais antiga). Devolve os ids desfeitos. */
export function desfazerMigracao(db: DB, id: string, lista: Migracao[] = MIGRACOES_REVERSIVEIS): string[] {
  const pos = lista.findIndex((m) => m.id === id);
  if (pos < 0) throw new Error(`Migração não encontrada: ${id}`);
  const feitas = new Set((db.prepare(`SELECT id FROM schema_migracoes`).all() as { id: string }[]).map((r) => r.id));
  const desfeitas: string[] = [];
  for (const m of lista.slice(pos).reverse()) {
    if (!feitas.has(m.id)) continue;
    db.exec("BEGIN");
    try {
      for (const sql of m.desce) db.exec(sql);
      db.prepare(`DELETE FROM schema_migracoes WHERE id = ?`).run(m.id);
      db.exec("COMMIT");
      desfeitas.push(m.id);
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  }
  return desfeitas;
}

export function listarMigracoes(db: DB, lista: Migracao[] = MIGRACOES_REVERSIVEIS) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migracoes (id TEXT PRIMARY KEY, descricao TEXT, aplicada_em TEXT NOT NULL DEFAULT (datetime('now')))`);
  const feitas = new Map((db.prepare(`SELECT id, aplicada_em FROM schema_migracoes`).all() as { id: string; aplicada_em: string }[]).map((r) => [r.id, r.aplicada_em]));
  return lista.map((m) => ({ id: m.id, descricao: m.descricao, aplicada_em: feitas.get(m.id) ?? null }));
}
