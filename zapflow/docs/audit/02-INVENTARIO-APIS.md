# Inventário das 116 APIs / integrações públicas

Fonte: `server/api-catalog.mjs` + `server/api-catalog-extra.mjs` → export `PUBLIC_API_CATALOG` (length 116).

**Runtime Consulta:** `hitCatalog` em `server/consult.mjs` e `server/intel/catalog-runtime.mjs`.

**custom_tools:** cópias conectáveis na UI (Connections / Biblioteca); a Consulta **não** executa pela tabela `custom_tools` — usa o catálogo em memória.

**Auth típica:** a maioria é pública sem chave. DataJud usa APIKey pública do CNJ (hardcoded no catálogo — valor omitido aqui). Headers extras quando `hasHeaders=true`.

**Uso por agentes WA:** não. Uso pela Consulta: sim via rotas/`call_public_api`/dossiês.

**Armazenamento:** respostas em geral **não** persistem; só entram em `dossier_json` / knowledge se ação/usuário salvar.

Legenda status: `stable` conforme flag do catálogo (false = instável conhecido, ex. DataJud 429).

---

## Jurídico (4)

### CNJ DataJud · TJSP (Justiça Estadual SP)

| Campo | Valor |
|---|---|
| ID | `cat_datajud_tjsp` |
| Provedor / host | api-publica.datajud.cnj.jus.br |
| Categoria | Jurídico |
| Finalidade | API oficial do CNJ — instável: costuma dar timeout ou HTTP 429 (limite de taxa). Não é bug do ZapFlow. |
| Método | `POST` |
| Endpoint | `https://api-publica.datajud.cnj.jus.br/api_publica_tjsp/_search` |
| Parâmetro | sem input obrigatório |
| Body template | sim |
| Headers custom | sim |
| Auth | via headers do catálogo (ver código; não documentar segredos) |
| Webhooks | não (pull HTTP na hora) |
| Stable | não (instável/rate-limit) |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### CNJ DataJud · TRF1 (Justiça Federal)

| Campo | Valor |
|---|---|
| ID | `cat_datajud_trf1` |
| Provedor / host | api-publica.datajud.cnj.jus.br |
| Categoria | Jurídico |
| Finalidade | Busca processo por número CNJ no TRF1. Servidor do CNJ rejeita rajadas (429) com frequência. |
| Método | `POST` |
| Endpoint | `https://api-publica.datajud.cnj.jus.br/api_publica_trf1/_search` |
| Parâmetro | sem input obrigatório |
| Body template | sim |
| Headers custom | sim |
| Auth | via headers do catálogo (ver código; não documentar segredos) |
| Webhooks | não (pull HTTP na hora) |
| Stable | não (instável/rate-limit) |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### CNJ DataJud · TST (Justiça do Trabalho)

| Campo | Valor |
|---|---|
| ID | `cat_datajud_tst` |
| Provedor / host | api-publica.datajud.cnj.jus.br |
| Categoria | Jurídico |
| Finalidade | Consulta trabalhista no TST via DataJud. Mesma instabilidade do cluster público do CNJ. |
| Método | `POST` |
| Endpoint | `https://api-publica.datajud.cnj.jus.br/api_publica_tst/_search` |
| Parâmetro | sem input obrigatório |
| Body template | sim |
| Headers custom | sim |
| Auth | via headers do catálogo (ver código; não documentar segredos) |
| Webhooks | não (pull HTTP na hora) |
| Stable | não (instável/rate-limit) |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### CNJ DataJud · STJ (Superior Tribunal)

| Campo | Valor |
|---|---|
| ID | `cat_datajud_stj` |
| Provedor / host | api-publica.datajud.cnj.jus.br |
| Categoria | Jurídico |
| Finalidade | Consulta no STJ via DataJud. Pode falhar por limite de taxa do CNJ. |
| Método | `POST` |
| Endpoint | `https://api-publica.datajud.cnj.jus.br/api_publica_stj/_search` |
| Parâmetro | sem input obrigatório |
| Body template | sim |
| Headers custom | sim |
| Auth | via headers do catálogo (ver código; não documentar segredos) |
| Webhooks | não (pull HTTP na hora) |
| Stable | não (instável/rate-limit) |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Empresas & Fiscal (7)

### BrasilAPI · Consulta CNPJ

| Campo | Valor |
|---|---|
| ID | `cat_cnpj` |
| Provedor / host | brasilapi.com.br |
| Categoria | Empresas & Fiscal |
| Finalidade | Razão social, situação cadastral, quadro de sócios (QSA), endereço e CNAE de qualquer empresa brasileira. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/cnpj/v1/{{input}}` |
| Parâmetro | `{{input}}` — ex. `19131243000197` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### ReceitaWS · Consulta CNPJ (Backup)

| Campo | Valor |
|---|---|
| ID | `cat_receitaws` |
| Provedor / host | receitaws.com.br |
| Categoria | Empresas & Fiscal |
| Finalidade | Fonte alternativa gratuita para consulta de CNPJ, atividades secundárias e capital social. |
| Método | `GET` |
| Endpoint | `https://receitaws.com.br/v1/cnpj/{{input}}` |
| Parâmetro | `{{input}}` — ex. `27865757000102` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Tabela NCM (Fiscal / Impostos)

| Campo | Valor |
|---|---|
| ID | `cat_ncm` |
| Provedor / host | brasilapi.com.br |
| Categoria | Empresas & Fiscal |
| Finalidade | Pesquisa códigos NCM oficiais do Mercosul por palavra-chave ou código para emissão de NF-e. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/ncm/v1?search={{input}}` |
| Parâmetro | `{{input}}` — ex. `computador` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### IBGE · Consulta CNAE (Atividade Econômica)

| Campo | Valor |
|---|---|
| ID | `cat_cnae` |
| Provedor / host | servicodados.ibge.gov.br |
| Categoria | Empresas & Fiscal |
| Finalidade | Detalha descrições e enquadramentos oficiais de códigos CNAE direto do IBGE. |
| Método | `GET` |
| Endpoint | `https://servicodados.ibge.gov.br/api/v2/cnae/classes/{{input}}` |
| Parâmetro | `{{input}}` — ex. `62015` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Corretoras Registradas na CVM

| Campo | Valor |
|---|---|
| ID | `cat_cvm` |
| Provedor / host | brasilapi.com.br |
| Categoria | Empresas & Fiscal |
| Finalidade | Lista oficial de corretoras de valores cadastradas na Comissão de Valores Mobiliários. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/cvm/corretoras/v1` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Corretora CVM por CNPJ

| Campo | Valor |
|---|---|
| ID | `cat_cvm_cnpj` |
| Provedor / host | brasilapi.com.br |
| Categoria | Empresas & Fiscal |
| Finalidade | Detalhe de corretora registrada na CVM pelo CNPJ. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/cvm/corretoras/v1/{{input}}` |
| Parâmetro | `{{input}}` — ex. `02332886000104` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Minha Receita · CNPJ (open-source)

| Campo | Valor |
|---|---|
| ID | `cat_minhareceita` |
| Provedor / host | minhareceita.org |
| Categoria | Empresas & Fiscal |
| Finalidade | Consulta CNPJ via Minha Receita (alternativa open-source à ReceitaWS). |
| Método | `GET` |
| Endpoint | `https://minhareceita.org/{{input}}` |
| Parâmetro | `{{input}}` — ex. `19131243000197` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Endereços & Frete (13)

### BrasilAPI · Consulta CEP v2 (com Geo)

| Campo | Valor |
|---|---|
| ID | `cat_cep` |
| Provedor / host | brasilapi.com.br |
| Categoria | Endereços & Frete |
| Finalidade | Endereço completo + latitude/longitude para cálculo de entrega, visita técnica ou cobertura regional. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/cep/v2/{{input}}` |
| Parâmetro | `{{input}}` — ex. `01310100` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### ViaCEP · Consulta CEP Clássica

| Campo | Valor |
|---|---|
| ID | `cat_viacep` |
| Provedor / host | viacep.com.br |
| Categoria | Endereços & Frete |
| Finalidade | Retorna logradouro, bairro, cidade, UF, código IBGE e SIAFI pelo CEP. |
| Método | `GET` |
| Endpoint | `https://viacep.com.br/ws/{{input}}/json/` |
| Parâmetro | `{{input}}` — ex. `01001000` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Consulta DDD (Cidades por Área)

| Campo | Valor |
|---|---|
| ID | `cat_ddd` |
| Provedor / host | brasilapi.com.br |
| Categoria | Endereços & Frete |
| Finalidade | Identifica estado e todas as cidades cobertas por um DDD do WhatsApp do cliente. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/ddd/v1/{{input}}` |
| Parâmetro | `{{input}}` — ex. `11` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### IBGE · Estados do Brasil

| Campo | Valor |
|---|---|
| ID | `cat_ibge_estados` |
| Provedor / host | servicodados.ibge.gov.br |
| Categoria | Endereços & Frete |
| Finalidade | Lista oficial das 27 unidades federativas com siglas, regiões e códigos IBGE. |
| Método | `GET` |
| Endpoint | `https://servicodados.ibge.gov.br/api/v1/localidades/estados` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### IBGE · Municípios por Estado (UF)

| Campo | Valor |
|---|---|
| ID | `cat_ibge_municipios` |
| Provedor / host | servicodados.ibge.gov.br |
| Categoria | Endereços & Frete |
| Finalidade | Lista todos os municípios oficiais de qualquer estado brasileiro pela sigla (ex: SP, RJ, MG). |
| Método | `GET` |
| Endpoint | `https://servicodados.ibge.gov.br/api/v1/localidades/estados/{{input}}/municipios` |
| Parâmetro | `{{input}}` — ex. `SP` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### OpenStreetMap · Geocodificação de Endereço

| Campo | Valor |
|---|---|
| ID | `cat_geo` |
| Provedor / host | nominatim.openstreetmap.org |
| Categoria | Endereços & Frete |
| Finalidade | Converte qualquer endereço ou ponto de referência em coordenadas geográficas. |
| Método | `GET` |
| Endpoint | `https://nominatim.openstreetmap.org/search?format=json&limit=2&q={{input}}` |
| Parâmetro | `{{input}}` — ex. `Avenida Paulista, Sao Paulo` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### OpenStreetMap · Reverse Geocode

| Campo | Valor |
|---|---|
| ID | `cat_geo_reverse` |
| Provedor / host | nominatim.openstreetmap.org |
| Categoria | Endereços & Frete |
| Finalidade | Converte latitude em endereço (lon fixo SP no exemplo — edite na conexão). |
| Método | `GET` |
| Endpoint | `https://nominatim.openstreetmap.org/reverse?format=json&lat={{input}}&lon=-46.6333` |
| Parâmetro | `{{input}}` — ex. `-23.5505` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Zippopotam · CEP internacional

| Campo | Valor |
|---|---|
| ID | `cat_zippopotam_br` |
| Provedor / host | api.zippopotam.us |
| Categoria | Endereços & Frete |
| Finalidade | CEP BR via Zippopotam (backup leve) + padrão pra outros países. |
| Método | `GET` |
| Endpoint | `https://api.zippopotam.us/br/{{input}}` |
| Parâmetro | `{{input}}` — ex. `01001-000` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### IBGE · Regiões do Brasil

| Campo | Valor |
|---|---|
| ID | `cat_ibge_regioes` |
| Provedor / host | servicodados.ibge.gov.br |
| Categoria | Endereços & Frete |
| Finalidade | Norte, Nordeste, Centro-Oeste, Sudeste, Sul — cluster regional de campanha. |
| Método | `GET` |
| Endpoint | `https://servicodados.ibge.gov.br/api/v1/localidades/regioes` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### IBGE · Distritos por UF

| Campo | Valor |
|---|---|
| ID | `cat_ibge_distritos` |
| Provedor / host | servicodados.ibge.gov.br |
| Categoria | Endereços & Frete |
| Finalidade | Distritos oficiais do estado — cobertura imobiliária / logística fina. |
| Método | `GET` |
| Endpoint | `https://servicodados.ibge.gov.br/api/v1/localidades/estados/{{input}}/distritos` |
| Parâmetro | `{{input}}` — ex. `SP` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### OpenStreetMap · Busca de endereço

| Campo | Valor |
|---|---|
| ID | `cat_nominatim_search` |
| Provedor / host | nominatim.openstreetmap.org |
| Categoria | Endereços & Frete |
| Finalidade | Geocode forward: texto → lat/lon pra visita e frete. |
| Método | `GET` |
| Endpoint | `https://nominatim.openstreetmap.org/search?q={{input}}&format=json&limit=5` |
| Parâmetro | `{{input}}` — ex. `Av Paulista Sao Paulo` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### ViaCEP · Lista CEPs por UF/cidade/rua

| Campo | Valor |
|---|---|
| ID | `cat_viacep_uf` |
| Provedor / host | viacep.com.br |
| Categoria | Endereços & Frete |
| Finalidade | Busca CEP por UF/cidade/logradouro — autocomplete de endereço. |
| Método | `GET` |
| Endpoint | `https://viacep.com.br/ws/{{input}}/json/` |
| Parâmetro | `{{input}}` — ex. `SP/Sao Paulo/Avenida Paulista` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### IBGE · Municípios por UF

| Campo | Valor |
|---|---|
| ID | `cat_ibge_municipios_uf` |
| Provedor / host | servicodados.ibge.gov.br |
| Categoria | Endereços & Frete |
| Finalidade | Todos os municípios da UF — cobertura comercial / frete. |
| Método | `GET` |
| Endpoint | `https://servicodados.ibge.gov.br/api/v1/localidades/estados/{{input}}/municipios` |
| Parâmetro | `{{input}}` — ex. `SP` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Financeiro (28)

### BrasilAPI · Taxas SELIC / CDI / IPCA

| Campo | Valor |
|---|---|
| ID | `cat_taxas` |
| Provedor / host | brasilapi.com.br |
| Categoria | Financeiro |
| Finalidade | Índices oficiais do Banco Central atualizados para simulações financeiras e contratos. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/taxas/v1` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Banco Central (BCB) · SELIC Diária (SGS 11)

| Campo | Valor |
|---|---|
| ID | `cat_bcb_selic` |
| Provedor / host | api.bcb.gov.br |
| Categoria | Financeiro |
| Finalidade | Últimas taxas SELIC diárias direto do Sistema de Séries Temporais do Banco Central. |
| Método | `GET` |
| Endpoint | `https://api.bcb.gov.br/dados/serie/bcdata.sgs.11/dados/ultimos/5?formato=json` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Banco Central (BCB) · IPCA Mensal (SGS 433)

| Campo | Valor |
|---|---|
| ID | `cat_bcb_ipca` |
| Provedor / host | api.bcb.gov.br |
| Categoria | Financeiro |
| Finalidade | Inflação oficial (IPCA mensal) direto do Banco Central para reajuste de contratos e aluguéis. |
| Método | `GET` |
| Endpoint | `https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados/ultimos/6?formato=json` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Banco Central (BCB) · Moedas PTAX Oficiais

| Campo | Valor |
|---|---|
| ID | `cat_bcb_ptax` |
| Provedor / host | olinda.bcb.gov.br |
| Categoria | Financeiro |
| Finalidade | Lista oficial de moedas suportadas pelo câmbio PTAX do Banco Central (API Olinda). |
| Método | `GET` |
| Endpoint | `https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/Moedas?$top=20&$format=json` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### AwesomeAPI · Cotação Dólar, Euro & BTC

| Campo | Valor |
|---|---|
| ID | `cat_cambio` |
| Provedor / host | economia.awesomeapi.com.br |
| Categoria | Financeiro |
| Finalidade | Câmbio em tempo real para importação, turismo, consultoria e precificação em dólar. |
| Método | `GET` |
| Endpoint | `https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,BTC-BRL` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Participantes Oficiais do Pix

| Campo | Valor |
|---|---|
| ID | `cat_pix_participantes` |
| Provedor / host | brasilapi.com.br |
| Categoria | Financeiro |
| Finalidade | Todos os bancos e fintechs autorizados pelo Banco Central no arranjo Pix com ISPB. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/pix/v1/participants` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Consulta Banco por Código COMPE

| Campo | Valor |
|---|---|
| ID | `cat_bancos` |
| Provedor / host | brasilapi.com.br |
| Categoria | Financeiro |
| Finalidade | Identifica qualquer instituição bancária brasileira pelo código (ex: 260 Nubank, 341 Itaú, 001 BB). |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/banks/v1/{{input}}` |
| Parâmetro | `{{input}}` — ex. `260` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Lista de Bancos (todos)

| Campo | Valor |
|---|---|
| ID | `cat_banks_all` |
| Provedor / host | brasilapi.com.br |
| Categoria | Financeiro |
| Finalidade | Todos os bancos brasileiros com código COMPE, ISPB e razão social. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/banks/v1` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Taxa SELIC

| Campo | Valor |
|---|---|
| ID | `cat_taxas_selic` |
| Provedor / host | brasilapi.com.br |
| Categoria | Financeiro |
| Finalidade | SELIC atual em 1 chamada (proposta, financiamento, reajuste). |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/taxas/v1/Selic` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Taxa CDI

| Campo | Valor |
|---|---|
| ID | `cat_taxas_cdi` |
| Provedor / host | brasilapi.com.br |
| Categoria | Financeiro |
| Finalidade | CDI atual para investimentos e contratos indexados. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/taxas/v1/CDI` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Taxa IPCA

| Campo | Valor |
|---|---|
| ID | `cat_taxas_ipca` |
| Provedor / host | brasilapi.com.br |
| Categoria | Financeiro |
| Finalidade | IPCA atual para reajuste de aluguel, honorário e mensalidade. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/taxas/v1/IPCA` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Moedas disponíveis (Câmbio)

| Campo | Valor |
|---|---|
| ID | `cat_cambio_moedas` |
| Provedor / host | brasilapi.com.br |
| Categoria | Financeiro |
| Finalidade | Lista oficial de moedas consultáveis no câmbio PTAX via BrasilAPI. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/cambio/v1/moedas` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Cotação USD (PTAX)

| Campo | Valor |
|---|---|
| ID | `cat_cambio_usd` |
| Provedor / host | brasilapi.com.br |
| Categoria | Financeiro |
| Finalidade | PTAX do dólar em data específica (YYYY-MM-DD). Útil pra contrato e importação. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/cambio/v1/cotacao/USD/{{input}}` |
| Parâmetro | `{{input}}` — ex. `2025-11-28` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Cotação EUR (PTAX)

| Campo | Valor |
|---|---|
| ID | `cat_cambio_eur` |
| Provedor / host | brasilapi.com.br |
| Categoria | Financeiro |
| Finalidade | PTAX do euro em data específica. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/cambio/v1/cotacao/EUR/{{input}}` |
| Parâmetro | `{{input}}` — ex. `2025-11-28` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### AwesomeAPI · Libra / Real

| Campo | Valor |
|---|---|
| ID | `cat_awesome_gbp` |
| Provedor / host | economia.awesomeapi.com.br |
| Categoria | Financeiro |
| Finalidade | Cotação GBP/BRL ao vivo pra importação e mentoria internacional. |
| Método | `GET` |
| Endpoint | `https://economia.awesomeapi.com.br/json/last/GBP-BRL` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### AwesomeAPI · Peso Argentino / Real

| Campo | Valor |
|---|---|
| ID | `cat_awesome_ars` |
| Provedor / host | economia.awesomeapi.com.br |
| Categoria | Financeiro |
| Finalidade | Cotação ARS/BRL — útil em negócios Mercosul. |
| Método | `GET` |
| Endpoint | `https://economia.awesomeapi.com.br/json/last/ARS-BRL` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Yahoo Finance · Ação B3 (ticker)

| Campo | Valor |
|---|---|
| ID | `cat_awesome_acoes` |
| Provedor / host | query1.finance.yahoo.com |
| Categoria | Financeiro |
| Finalidade | Cotação de ação da B3 (ex: PETR4, VALE3, ITUB4) via Yahoo Finance. |
| Método | `GET` |
| Endpoint | `https://query1.finance.yahoo.com/v8/finance/chart/{{input}}.SA?interval=1d&range=5d` |
| Parâmetro | `{{input}}` — ex. `PETR4` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### CoinGecko · Preço Cripto (BTC/ETH)

| Campo | Valor |
|---|---|
| ID | `cat_coingecko` |
| Provedor / host | api.coingecko.com |
| Categoria | Financeiro |
| Finalidade | Preço de BTC, ETH e SOL em BRL/USD sem chave. |
| Método | `GET` |
| Endpoint | `https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=brl,usd` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Frankfurter · Câmbio ECB (EUR base)

| Campo | Valor |
|---|---|
| ID | `cat_frankfurter` |
| Provedor / host | api.frankfurter.app |
| Categoria | Financeiro |
| Finalidade | Câmbio oficial do Banco Central Europeu (sem key). |
| Método | `GET` |
| Endpoint | `https://api.frankfurter.app/latest?from=EUR&to=BRL,USD,GBP` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Binlist · BIN do cartão

| Campo | Valor |
|---|---|
| ID | `cat_binlist` |
| Provedor / host | lookup.binlist.net |
| Categoria | Financeiro |
| Finalidade | Bandeira, banco e país do cartão pelos 6–8 primeiros dígitos (fraude/checkout). |
| Método | `GET` |
| Endpoint | `https://lookup.binlist.net/{{input}}` |
| Parâmetro | `{{input}}` — ex. `45717360` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Banco Central · USD venda (SGS 1)

| Campo | Valor |
|---|---|
| ID | `cat_bcb_usd` |
| Provedor / host | api.bcb.gov.br |
| Categoria | Financeiro |
| Finalidade | Últimas cotações USD (venda) direto do SGS/BCB. |
| Método | `GET` |
| Endpoint | `https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados/ultimos/5?formato=json` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Banco Central · Euro (SGS 21619)

| Campo | Valor |
|---|---|
| ID | `cat_bcb_euro` |
| Provedor / host | api.bcb.gov.br |
| Categoria | Financeiro |
| Finalidade | Série histórica recente do euro no BCB. |
| Método | `GET` |
| Endpoint | `https://api.bcb.gov.br/dados/serie/bcdata.sgs.21619/dados/ultimos/5?formato=json` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Open ER API · Câmbio USD base

| Campo | Valor |
|---|---|
| ID | `cat_er_api` |
| Provedor / host | open.er-api.com |
| Categoria | Financeiro |
| Finalidade | Tabela ampla de câmbio (USD base) sem chave. |
| Método | `GET` |
| Endpoint | `https://open.er-api.com/v6/latest/USD` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BCB · Expectativa Focus SELIC

| Campo | Valor |
|---|---|
| ID | `cat_bcb_focus_selic` |
| Provedor / host | olinda.bcb.gov.br |
| Categoria | Financeiro |
| Finalidade | Expectativa de mercado (Focus) pra SELIC — propostas longas. |
| Método | `GET` |
| Endpoint | `https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoSelic?$top=5&$format=json&$orderby=Data%20desc` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Binance · Ticker BTC/USDT

| Campo | Valor |
|---|---|
| ID | `cat_binance_btc` |
| Provedor / host | api.binance.com |
| Categoria | Financeiro |
| Finalidade | Preço spot BTC na Binance — checkout cripto. |
| Método | `GET` |
| Endpoint | `https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### CoinCap · Ativo cripto

| Campo | Valor |
|---|---|
| ID | `cat_coincap_btc` |
| Provedor / host | api.coincap.io |
| Categoria | Financeiro |
| Finalidade | Market cap / preço USD de qualquer ativo CoinCap. |
| Método | `GET` |
| Endpoint | `https://api.coincap.io/v2/assets/{{input}}` |
| Parâmetro | `{{input}}` — ex. `bitcoin` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### AwesomeAPI · Pares de câmbio disponíveis

| Campo | Valor |
|---|---|
| ID | `cat_awesome_available` |
| Provedor / host | economia.awesomeapi.com.br |
| Categoria | Financeiro |
| Finalidade | Lista de pares cotáveis — precificação multi-moeda. |
| Método | `GET` |
| Endpoint | `https://economia.awesomeapi.com.br/json/available` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Frankfurter · Conversão rápida

| Campo | Valor |
|---|---|
| ID | `cat_exchangerate_host` |
| Provedor / host | api.frankfurter.app |
| Categoria | Financeiro |
| Finalidade | Converte valor USD→BRL com taxa ECB. |
| Método | `GET` |
| Endpoint | `https://api.frankfurter.app/latest?amount={{input}}&from=USD&to=BRL` |
| Parâmetro | `{{input}}` — ex. `100` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Governo & Licitações (6)

### PNCP · Licitações e Compras Públicas

| Campo | Valor |
|---|---|
| ID | `cat_pncp` |
| Provedor / host | pncp.gov.br |
| Categoria | Governo & Licitações |
| Finalidade | Consulta editais e pregões eletrônicos publicados no Portal Nacional de Contratações Públicas. |
| Método | `GET` |
| Endpoint | `https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=20250101&dataFinal=20250105&codigoModalidadeContratacao=6&pagina=1&tamanhoPagina=10` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Câmara dos Deputados · Deputados Ativos

| Campo | Valor |
|---|---|
| ID | `cat_camara_deputados` |
| Provedor / host | dadosabertos.camara.leg.br |
| Categoria | Governo & Licitações |
| Finalidade | Dados abertos oficiais dos deputados federais em exercício, partidos, UFs e gabinetes. |
| Método | `GET` |
| Endpoint | `https://dadosabertos.camara.leg.br/api/v2/deputados?itens=5&ordem=ASC&ordenarPor=nome` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Câmara dos Deputados · Projetos de Lei (PL)

| Campo | Valor |
|---|---|
| ID | `cat_camara_pls` |
| Provedor / host | dadosabertos.camara.leg.br |
| Categoria | Governo & Licitações |
| Finalidade | Acompanha projetos de lei recentes em tramitação na Câmara dos Deputados. |
| Método | `GET` |
| Endpoint | `https://dadosabertos.camara.leg.br/api/v2/proposicoes?siglaTipo=PL&itens=5` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Senado Federal · Senadores em Exercício

| Campo | Valor |
|---|---|
| ID | `cat_senado` |
| Provedor / host | legis.senado.leg.br |
| Categoria | Governo & Licitações |
| Finalidade | Lista oficial em JSON dos senadores federais em exercício e suas bancadas. |
| Método | `GET` |
| Endpoint | `https://legis.senado.leg.br/dadosabertos/senador/lista/atual.json` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### IBGE · Frequência de Nomes no Brasil

| Campo | Valor |
|---|---|
| ID | `cat_ibge_nomes` |
| Provedor / host | servicodados.ibge.gov.br |
| Categoria | Governo & Licitações |
| Finalidade | Estatísticas censitárias oficiais do IBGE sobre frequência de nomes por década no Brasil. |
| Método | `GET` |
| Endpoint | `https://servicodados.ibge.gov.br/api/v2/censos/nomes/{{input}}` |
| Parâmetro | `{{input}}` — ex. `matheus` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Câmara · Partidos políticos

| Campo | Valor |
|---|---|
| ID | `cat_camara_partidos` |
| Provedor / host | dadosabertos.camara.leg.br |
| Categoria | Governo & Licitações |
| Finalidade | Partidos na Câmara — contexto institucional / advocacy. |
| Método | `GET` |
| Endpoint | `https://dadosabertos.camara.leg.br/api/v2/partidos?itens=20&ordem=ASC&ordenarPor=sigla` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Veículos & Seguros (4)

### BrasilAPI · Tabela FIPE (Carros)

| Campo | Valor |
|---|---|
| ID | `cat_fipe` |
| Provedor / host | brasilapi.com.br |
| Categoria | Veículos & Seguros |
| Finalidade | Lista oficial de marcas e referências da Tabela FIPE para revendas, oficinas e seguradoras. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/fipe/marcas/v1/carros` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Tabela FIPE (Motos)

| Campo | Valor |
|---|---|
| ID | `cat_fipe_motos` |
| Provedor / host | brasilapi.com.br |
| Categoria | Veículos & Seguros |
| Finalidade | Lista oficial de marcas de motocicletas na Tabela FIPE. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/fipe/marcas/v1/motos` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Tabela FIPE (Caminhões)

| Campo | Valor |
|---|---|
| ID | `cat_fipe_caminhoes` |
| Provedor / host | brasilapi.com.br |
| Categoria | Veículos & Seguros |
| Finalidade | Lista oficial de marcas de caminhões e utilitários pesados na Tabela FIPE. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/fipe/marcas/v1/caminhoes` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Tabelas de referência FIPE

| Campo | Valor |
|---|---|
| ID | `cat_fipe_tabelas` |
| Provedor / host | brasilapi.com.br |
| Categoria | Veículos & Seguros |
| Finalidade | Meses/códigos de referência da tabela FIPE vigentes. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/fipe/tabelas/v1` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Agenda & Operação (16)

### BrasilAPI · Feriados Nacionais

| Campo | Valor |
|---|---|
| ID | `cat_feriados` |
| Provedor / host | brasilapi.com.br |
| Categoria | Agenda & Operação |
| Finalidade | Evita agendar reuniões, entregas ou visitas técnicas em feriados nacionais. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/feriados/v1/{{input}}` |
| Parâmetro | `{{input}}` — ex. `2026` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · CPTEC/INPE Cidades (Meteorologia)

| Campo | Valor |
|---|---|
| ID | `cat_cptec` |
| Provedor / host | brasilapi.com.br |
| Categoria | Agenda & Operação |
| Finalidade | Busca código oficial da cidade no CPTEC/INPE para previsão do tempo e ondas no Brasil. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/cptec/v1/cidade/{{input}}` |
| Parâmetro | `{{input}}` — ex. `Sao Paulo` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Open-Meteo · Previsão do Tempo Ao Vivo

| Campo | Valor |
|---|---|
| ID | `cat_clima` |
| Provedor / host | api.open-meteo.com |
| Categoria | Agenda & Operação |
| Finalidade | Temperatura e clima atual para logística, eventos externos, obras e agronegócio. |
| Método | `GET` |
| Endpoint | `https://api.open-meteo.com/v1/forecast?latitude=-23.55&longitude=-46.63&current_weather=true` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Clima nas Capitais

| Campo | Valor |
|---|---|
| ID | `cat_cptec_capital` |
| Provedor / host | brasilapi.com.br |
| Categoria | Agenda & Operação |
| Finalidade | Condições atuais em todas as capitais — logística e visitas externas. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/cptec/v1/clima/capital` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Previsão CPTEC por cidade

| Campo | Valor |
|---|---|
| ID | `cat_cptec_previsao` |
| Provedor / host | brasilapi.com.br |
| Categoria | Agenda & Operação |
| Finalidade | Previsão do tempo pelo código da cidade CPTEC (busque o código antes). |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/cptec/v1/clima/previsao/{{input}}` |
| Parâmetro | `{{input}}` — ex. `244` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Ondas / Marinha (CPTEC)

| Campo | Valor |
|---|---|
| ID | `cat_cptec_ondas` |
| Provedor / host | brasilapi.com.br |
| Categoria | Agenda & Operação |
| Finalidade | Condições de ondas pra negócios de praia, pesca, turismo náutico. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/cptec/v1/ondas/{{input}}` |
| Parâmetro | `{{input}}` — ex. `241` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### TimeAPI · Fuso horário

| Campo | Valor |
|---|---|
| ID | `cat_worldtime` |
| Provedor / host | timeapi.io |
| Categoria | Agenda & Operação |
| Finalidade | Hora local e UTC offset pra agendar calls com leads de outro fuso. |
| Método | `GET` |
| Endpoint | `https://timeapi.io/api/Time/current/zone?timeZone={{input}}` |
| Parâmetro | `{{input}}` — ex. `America/Sao_Paulo` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Open-Meteo · Qualidade do ar (SP)

| Campo | Valor |
|---|---|
| ID | `cat_air_quality` |
| Provedor / host | air-quality-api.open-meteo.com |
| Categoria | Agenda & Operação |
| Finalidade | Índice de qualidade do ar em SP — visitas externas / clínica / eventos. |
| Método | `GET` |
| Endpoint | `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=-23.55&longitude=-46.63&current=european_aqi,pm10,pm2_5` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Sunrise-Sunset · Nascer/pôr do sol

| Campo | Valor |
|---|---|
| ID | `cat_sunrise` |
| Provedor / host | api.sunrise-sunset.org |
| Categoria | Agenda & Operação |
| Finalidade | Horário de sol em SP — agenda de visitas externas / obras / eventos. |
| Método | `GET` |
| Endpoint | `https://api.sunrise-sunset.org/json?lat=-23.55&lng=-46.63&formatted=0` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Nager.Date · Feriados por país

| Campo | Valor |
|---|---|
| ID | `cat_nager_holidays` |
| Provedor / host | date.nager.at |
| Categoria | Agenda & Operação |
| Finalidade | Feriados BR (padrão) — troca o país na URL pra leads internacionais. |
| Método | `GET` |
| Endpoint | `https://date.nager.at/api/v3/PublicHolidays/{{input}}/BR` |
| Parâmetro | `{{input}}` — ex. `2026` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### QR Server · Gerar QR Code

| Campo | Valor |
|---|---|
| ID | `cat_qrcode` |
| Provedor / host | api.qrserver.com |
| Categoria | Agenda & Operação |
| Finalidade | QR pra Pix, link de reunião ou landing do cliente. |
| Método | `GET` |
| Endpoint | `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data={{input}}` |
| Parâmetro | `{{input}}` — ex. `https://zapflow.local` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Open-Meteo · Previsão 7 dias (SP)

| Campo | Valor |
|---|---|
| ID | `cat_openmeteo_forecast` |
| Provedor / host | api.open-meteo.com |
| Categoria | Agenda & Operação |
| Finalidade | Previsão semanal SP pra visitas, entregas e eventos. |
| Método | `GET` |
| Endpoint | `https://api.open-meteo.com/v1/forecast?latitude=-23.55&longitude=-46.63&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=America%2FSao_Paulo` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### DiceBear · Avatar placeholder

| Campo | Valor |
|---|---|
| ID | `cat_dicebear` |
| Provedor / host | api.dicebear.com |
| Categoria | Agenda & Operação |
| Finalidade | Avatar com iniciais quando o lead não tem foto. |
| Método | `GET` |
| Endpoint | `https://api.dicebear.com/9.x/initials/svg?seed={{input}}` |
| Parâmetro | `{{input}}` — ex. `Maria Silva` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### is.gd · Encurtador de URL

| Campo | Valor |
|---|---|
| ID | `cat_isgd` |
| Provedor / host | is.gd |
| Categoria | Agenda & Operação |
| Finalidade | Link curto pra WhatsApp / SMS / campanha. |
| Método | `GET` |
| Endpoint | `https://is.gd/create.php?format=json&url={{input}}` |
| Parâmetro | `{{input}}` — ex. `https://example.com/landing` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### RandomUser · Persona demo BR

| Campo | Valor |
|---|---|
| ID | `cat_randomuser` |
| Provedor / host | randomuser.me |
| Categoria | Agenda & Operação |
| Finalidade | Gera lead fictício BR pra demo/treino de funil. |
| Método | `GET` |
| Endpoint | `https://randomuser.me/api/?nat=br&results=1` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### JokeAPI · Piada limpa (engajamento)

| Campo | Valor |
|---|---|
| ID | `cat_jokeapi` |
| Provedor / host | v2.jokeapi.dev |
| Categoria | Agenda & Operação |
| Finalidade | Microconteúdo safe pra quebrar gelo em follow-up tech. |
| Método | `GET` |
| Endpoint | `https://v2.jokeapi.dev/joke/Programming?safe-mode&type=single` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Produtos & Varejo (8)

### BrasilAPI · Consulta Livro por ISBN

| Campo | Valor |
|---|---|
| ID | `cat_isbn` |
| Provedor / host | brasilapi.com.br |
| Categoria | Produtos & Varejo |
| Finalidade | Retorna título, autor, editora, sinopse e páginas de livros brasileiros pelo código ISBN. |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/isbn/v1/{{input}}` |
| Parâmetro | `{{input}}` — ex. `9788545702870` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Open Food Facts · Código de Barras (EAN)

| Campo | Valor |
|---|---|
| ID | `cat_ean` |
| Provedor / host | world.openfoodfacts.org |
| Categoria | Produtos & Varejo |
| Finalidade | Retorna nome, marca, tabela nutricional e ingredientes de qualquer produto pelo código de barras. |
| Método | `GET` |
| Endpoint | `https://world.openfoodfacts.org/api/v2/product/{{input}}.json` |
| Parâmetro | `{{input}}` — ex. `7894900011517` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Open Library · Livro por ISBN

| Campo | Valor |
|---|---|
| ID | `cat_openlibrary` |
| Provedor / host | openlibrary.org |
| Categoria | Produtos & Varejo |
| Finalidade | Metadados de livro internacional (complemento ao ISBN BrasilAPI). |
| Método | `GET` |
| Endpoint | `https://openlibrary.org/isbn/{{input}}.json` |
| Parâmetro | `{{input}}` — ex. `9780140328721` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Open Food Facts · Busca produto

| Campo | Valor |
|---|---|
| ID | `cat_openfood_search` |
| Provedor / host | world.openfoodfacts.org |
| Categoria | Produtos & Varejo |
| Finalidade | Busca produtos alimentícios por nome — catálogo e nutri. |
| Método | `GET` |
| Endpoint | `https://world.openfoodfacts.org/cgi/search.pl?search_terms={{input}}&search_simple=1&json=1&page_size=5` |
| Parâmetro | `{{input}}` — ex. `guarana` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · NCM por código exato

| Campo | Valor |
|---|---|
| ID | `cat_ncm_codigo` |
| Provedor / host | brasilapi.com.br |
| Categoria | Produtos & Varejo |
| Finalidade | Lookup NCM pelo código (complemento da busca por nome). |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/ncm/v1/{{input}}` |
| Parâmetro | `{{input}}` — ex. `33049910` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Google Books · Busca livro

| Campo | Valor |
|---|---|
| ID | `cat_google_books` |
| Provedor / host | www.googleapis.com |
| Categoria | Produtos & Varejo |
| Finalidade | Catálogo de livros pra loja / infoproduto / nutri. |
| Método | `GET` |
| Endpoint | `https://www.googleapis.com/books/v1/volumes?q={{input}}&maxResults=5` |
| Parâmetro | `{{input}}` — ex. `inteligência emocional` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### DummyJSON · Busca produto (demo catálogo)

| Campo | Valor |
|---|---|
| ID | `cat_ml_search` |
| Provedor / host | dummyjson.com |
| Categoria | Produtos & Varejo |
| Finalidade | Busca produtos demo pra treinar catálogo/preço (substituto estável do MLB). |
| Método | `GET` |
| Endpoint | `https://dummyjson.com/products/search?q={{input}}&limit=5` |
| Parâmetro | `{{input}}` — ex. `phone` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Parallelum · FIPE marcas (carros)

| Campo | Valor |
|---|---|
| ID | `cat_fipe_marcas` |
| Provedor / host | parallelum.com.br |
| Categoria | Produtos & Varejo |
| Finalidade | Lista de marcas FIPE — orçamento automotivo / garantia. |
| Método | `GET` |
| Endpoint | `https://parallelum.com.br/fipe/api/v1/carros/marcas` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Tech & Web (10)

### RDAP Registro.br · Checar Domínio .com.br

| Campo | Valor |
|---|---|
| ID | `cat_registrobr` |
| Provedor / host | rdap.registro.br |
| Categoria | Tech & Web |
| Finalidade | Consulta oficial do Registro.br para verificar titularidade, status e disponibilidade de domínios .br. |
| Método | `GET` |
| Endpoint | `https://rdap.registro.br/domain/{{input}}` |
| Parâmetro | `{{input}}` — ex. `google.com.br` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### GitHub · Perfil Público de Desenvolvedor

| Campo | Valor |
|---|---|
| ID | `cat_github` |
| Provedor / host | api.github.com |
| Categoria | Tech & Web |
| Finalidade | Consulta bio, repositórios públicos e seguidores para recrutamento e prospecção tech. |
| Método | `GET` |
| Endpoint | `https://api.github.com/users/{{input}}` |
| Parâmetro | `{{input}}` — ex. `matheusmongarde` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### RDAP · Domínio .com / genérico

| Campo | Valor |
|---|---|
| ID | `cat_rdap_com` |
| Provedor / host | rdap.org |
| Categoria | Tech & Web |
| Finalidade | WHOIS/RDAP internacional pra auditoria de site do lead. |
| Método | `GET` |
| Endpoint | `https://rdap.org/domain/{{input}}` |
| Parâmetro | `{{input}}` — ex. `google.com` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Google DNS-over-HTTPS · Resolve domínio

| Campo | Valor |
|---|---|
| ID | `cat_dns_google` |
| Provedor / host | dns.google |
| Categoria | Tech & Web |
| Finalidade | Resolve IP do domínio do lead (site no ar? CDN?). |
| Método | `GET` |
| Endpoint | `https://dns.google/resolve?name={{input}}&type=A` |
| Parâmetro | `{{input}}` — ex. `google.com` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### crt.sh · Certificados SSL do domínio

| Campo | Valor |
|---|---|
| ID | `cat_crtsh` |
| Provedor / host | crt.sh |
| Categoria | Tech & Web |
| Finalidade | Histórico de certificados HTTPS — prova que o domínio existe e é usado. |
| Método | `GET` |
| Endpoint | `https://crt.sh/?q={{input}}&output=json` |
| Parâmetro | `{{input}}` — ex. `example.com` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### GitHub · Repositórios do usuário

| Campo | Valor |
|---|---|
| ID | `cat_github_repos` |
| Provedor / host | api.github.com |
| Categoria | Tech & Web |
| Finalidade | Últimos repos públicos — qualificação de lead tech. |
| Método | `GET` |
| Endpoint | `https://api.github.com/users/{{input}}/repos?per_page=5&sort=updated` |
| Parâmetro | `{{input}}` — ex. `torvalds` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Clearbit · Logo da empresa (domínio)

| Campo | Valor |
|---|---|
| ID | `cat_clearbit_logo` |
| Provedor / host | logo.clearbit.com |
| Categoria | Tech & Web |
| Finalidade | URL da logo pelo domínio — avatar limpo na ficha do cliente PJ. |
| Método | `GET` |
| Endpoint | `https://logo.clearbit.com/{{input}}` |
| Parâmetro | `{{input}}` — ex. `nubank.com.br` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### BrasilAPI · Domínio .br (status)

| Campo | Valor |
|---|---|
| ID | `cat_registrobr_brasilapi` |
| Provedor / host | brasilapi.com.br |
| Categoria | Tech & Web |
| Finalidade | Status simplificado do .br (backup do RDAP Registro.br). |
| Método | `GET` |
| Endpoint | `https://brasilapi.com.br/api/registrobr/v1/{{input}}` |
| Parâmetro | `{{input}}` — ex. `google.com.br` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### httpbin · Meu IP de saída

| Campo | Valor |
|---|---|
| ID | `cat_httpbin_ip` |
| Provedor / host | httpbin.org |
| Categoria | Tech & Web |
| Finalidade | IP de saída do ZapFlow — debug de webhook/whitelist. |
| Método | `GET` |
| Endpoint | `https://httpbin.org/ip` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Cloudflare · Trace / debug rede

| Campo | Valor |
|---|---|
| ID | `cat_cloudflare_trace` |
| Provedor / host | www.cloudflare.com |
| Categoria | Tech & Web |
| Finalidade | Diagnóstico de rede (colo, IP, TLS) pra suporte técnico. |
| Método | `GET` |
| Endpoint | `https://www.cloudflare.com/cdn-cgi/trace` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Automação (1)

### Webhook Universal (n8n / Make / ERP)

| Campo | Valor |
|---|---|
| ID | `cat_webhook` |
| Provedor / host | httpbin.org |
| Categoria | Automação |
| Finalidade | Demo ao vivo via httpbin.org. Ao conectar de verdade, troque a URL pelo seu webhook n8n/Make/ERP. |
| Método | `POST` |
| Endpoint | `https://httpbin.org/post` |
| Parâmetro | sem input obrigatório |
| Body template | sim |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Rastreamento & Origem (10)

### IP-API · Geolocalização por IP

| Campo | Valor |
|---|---|
| ID | `cat_ip_geo` |
| Provedor / host | ip-api.com |
| Categoria | Rastreamento & Origem |
| Finalidade | País, cidade, ISP e coords a partir do IP — origem do clique / sessão. |
| Método | `GET` |
| Endpoint | `http://ip-api.com/json/{{input}}?fields=status,message,country,regionName,city,zip,lat,lon,isp,query` |
| Parâmetro | `{{input}}` — ex. `8.8.8.8` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### REST Countries · País por nome

| Campo | Valor |
|---|---|
| ID | `cat_restcountries` |
| Provedor / host | restcountries.com |
| Categoria | Rastreamento & Origem |
| Finalidade | Moeda, DDI, região e bandeira do país — leads internacionais. |
| Método | `GET` |
| Endpoint | `https://restcountries.com/v3.1/name/{{input}}` |
| Parâmetro | `{{input}}` — ex. `brazil` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Agify · Idade estimada pelo nome

| Campo | Valor |
|---|---|
| ID | `cat_agify` |
| Provedor / host | api.agify.io |
| Categoria | Rastreamento & Origem |
| Finalidade | Estimativa demográfica pelo primeiro nome (segmentação leve de copy). |
| Método | `GET` |
| Endpoint | `https://api.agify.io/?name={{input}}&country_id=BR` |
| Parâmetro | `{{input}}` — ex. `matheus` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Genderize · Gênero estimado pelo nome

| Campo | Valor |
|---|---|
| ID | `cat_genderize` |
| Provedor / host | api.genderize.io |
| Categoria | Rastreamento & Origem |
| Finalidade | Sinal demográfico pelo nome — personalização de mensagem (usar com ética). |
| Método | `GET` |
| Endpoint | `https://api.genderize.io/?name={{input}}&country_id=BR` |
| Parâmetro | `{{input}}` — ex. `fernanda` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Nationalize · Nacionalidade pelo nome

| Campo | Valor |
|---|---|
| ID | `cat_nationalize` |
| Provedor / host | api.nationalize.io |
| Categoria | Rastreamento & Origem |
| Finalidade | Probabilidade de origem do nome — leads internacionais / diaspora. |
| Método | `GET` |
| Endpoint | `https://api.nationalize.io/?name={{input}}` |
| Parâmetro | `{{input}}` — ex. `silva` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Kickbox · E-mail descartável?

| Campo | Valor |
|---|---|
| ID | `cat_disposable_email` |
| Provedor / host | open.kickbox.com |
| Categoria | Rastreamento & Origem |
| Finalidade | Detecta e-mail temporário no cadastro (anti-fraude lead). |
| Método | `GET` |
| Endpoint | `https://open.kickbox.com/v1/disposable/{{input}}` |
| Parâmetro | `{{input}}` — ex. `teste@mailinator.com` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### ipapi.co · Geo por IP (backup)

| Campo | Valor |
|---|---|
| ID | `cat_ipapi_co` |
| Provedor / host | ipapi.co |
| Categoria | Rastreamento & Origem |
| Finalidade | Backup de geolocalização por IP (JSON HTTPS). |
| Método | `GET` |
| Endpoint | `https://ipapi.co/{{input}}/json/` |
| Parâmetro | `{{input}}` — ex. `8.8.8.8` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Gravatar · Avatar por e-mail (hash MD5)

| Campo | Valor |
|---|---|
| ID | `cat_gravatar` |
| Provedor / host | www.gravatar.com |
| Categoria | Rastreamento & Origem |
| Finalidade | Checa se o e-mail tem foto pública (enrichment visual do lead). |
| Método | `GET` |
| Endpoint | `https://www.gravatar.com/avatar/{{input}}?d=404&s=200` |
| Parâmetro | `{{input}}` — ex. `0bc83cb571cd1c50ba6f3e8a78ef1346` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Hipolabs · Universidades BR

| Campo | Valor |
|---|---|
| ID | `cat_universities_br` |
| Provedor / host | universities.hipolabs.com |
| Categoria | Rastreamento & Origem |
| Finalidade | Universidades brasileiras por nome — edtech / B2B educação. |
| Método | `GET` |
| Endpoint | `https://universities.hipolabs.com/search?country=Brazil&name={{input}}` |
| Parâmetro | `{{input}}` — ex. `São Paulo` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### REST Countries · País por código ISO

| Campo | Valor |
|---|---|
| ID | `cat_restcountries_code` |
| Provedor / host | restcountries.com |
| Categoria | Rastreamento & Origem |
| Finalidade | Lookup por ISO (BR, US, AR) no enrichment de lead. |
| Método | `GET` |
| Endpoint | `https://restcountries.com/v3.1/alpha/{{input}}` |
| Parâmetro | `{{input}}` — ex. `BR` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Pesquisa & Contexto (4)

### Wikipedia · Resumo da entidade

| Campo | Valor |
|---|---|
| ID | `cat_wikipedia` |
| Provedor / host | pt.wikipedia.org |
| Categoria | Pesquisa & Contexto |
| Finalidade | Resumo rápido de empresa, cidade ou tema pra briefing do vendedor. |
| Método | `GET` |
| Endpoint | `https://pt.wikipedia.org/api/rest_v1/page/summary/{{input}}` |
| Parâmetro | `{{input}}` — ex. `São_Paulo` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Quotable · Frase (copy / social)

| Campo | Valor |
|---|---|
| ID | `cat_quotable` |
| Provedor / host | api.quotable.io |
| Categoria | Pesquisa & Contexto |
| Finalidade | Frase aleatória em inglês pra spark de copy (infoprodutor/agência). |
| Método | `GET` |
| Endpoint | `https://api.quotable.io/random` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Advice Slip · Conselho rápido

| Campo | Valor |
|---|---|
| ID | `cat_advice` |
| Provedor / host | api.adviceslip.com |
| Categoria | Pesquisa & Contexto |
| Finalidade | Microconteúdo leve pra engajamento / stories (use com critério). |
| Método | `GET` |
| Endpoint | `https://api.adviceslip.com/advice` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Universities · Universidades por país

| Campo | Valor |
|---|---|
| ID | `cat_univ` |
| Provedor / host | universities.hipolabs.com |
| Categoria | Pesquisa & Contexto |
| Finalidade | Lista universidades — leads edtech / B2B educação. |
| Método | `GET` |
| Endpoint | `http://universities.hipolabs.com/search?country={{input}}` |
| Parâmetro | `{{input}}` — ex. `Brazil` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |


## Jurídico & Compliance (5)

### Crossref · DOI / paper

| Campo | Valor |
|---|---|
| ID | `cat_crossref` |
| Provedor / host | api.crossref.org |
| Categoria | Jurídico & Compliance |
| Finalidade | Metadados de artigo científico — briefings e compliance. |
| Método | `GET` |
| Endpoint | `https://api.crossref.org/works/{{input}}` |
| Parâmetro | `{{input}}` — ex. `10.1038/nature14539` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Câmara · Busca deputados por nome

| Campo | Valor |
|---|---|
| ID | `cat_camara_deputados_nome` |
| Provedor / host | dadosabertos.camara.leg.br |
| Categoria | Jurídico & Compliance |
| Finalidade | Deputados por nome — relacionamento público / compliance. |
| Método | `GET` |
| Endpoint | `https://dadosabertos.camara.leg.br/api/v2/deputados?nome={{input}}&ordem=ASC&ordenarPor=nome` |
| Parâmetro | `{{input}}` — ex. `silva` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### PubMed · Busca artigos (NIH)

| Campo | Valor |
|---|---|
| ID | `cat_pubmed` |
| Provedor / host | eutils.ncbi.nlm.nih.gov |
| Categoria | Jurídico & Compliance |
| Finalidade | IDs de papers — nutricionista / health / compliance. |
| Método | `GET` |
| Endpoint | `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=5&term={{input}}` |
| Parâmetro | `{{input}}` — ex. `diabetes nutrition` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### OpenCNPJ · Espelho CNPJ

| Campo | Valor |
|---|---|
| ID | `cat_brasil_api_cnpj_alt` |
| Provedor / host | api.opencnpj.org |
| Categoria | Jurídico & Compliance |
| Finalidade | Fonte alternativa de CNPJ (fallback enrichment). |
| Método | `GET` |
| Endpoint | `https://api.opencnpj.org/{{input}}` |
| Parâmetro | `{{input}}` — ex. `00000000000191` |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

### Senado · Lista de senadores

| Campo | Valor |
|---|---|
| ID | `cat_senado_senadores` |
| Provedor / host | legis.senado.leg.br |
| Categoria | Jurídico & Compliance |
| Finalidade | Senadores em exercício — mapa político / compliance. |
| Método | `GET` |
| Endpoint | `https://legis.senado.leg.br/dadosabertos/senador/lista/atual.json` |
| Parâmetro | sem input obrigatório |
| Body template | não |
| Headers custom | não |
| Auth | nenhuma / pública |
| Webhooks | não (pull HTTP na hora) |
| Stable | sim |
| Implementação | catálogo + `hitCatalog` |
| Módulos | Consulta (rotas/dossiê/reasoner); Biblioteca/Conectadas (UI); teste `POST /api/custom-tools/:id/test` |
| Persistência | não automática |
| Agentes WA | não |
| Consulta | sim |

