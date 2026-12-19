# Esquemas XSD oficiais da NFS-e Nacional

Baixados de https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica (sem alteração):

- `producao/`: NFSe-ESQUEMAS_XSD-v1.01 (esquemas-xsd-v1.01-20260209.zip), leiaute 1.01, endereço https://sefin.nfse.gov.br/SefinNacional.
  A produção roda 1.01 e 1.02 em paralelo; o 1.02 fica em outro endereço (/v2), que a Central só vai usar depois de confirmado.
- `producao-restrita/`: Esquemas XSD Produção Restrita 20261208 (leiaute 1.02, NT 009 v1.02: grupos IBS/CBS, nova chave da NFS-e).
  É o mesmo conteúdo do esquemas-xsd-v1.02-20261208.zip da Documentação Atual (SHA-256 1674752917cd…29e3).

A Central valida a DPS e o pedido de cancelamento contra o conjunto do ambiente escolhido antes de enviar, usando o arquivo da
versão do ambiente (DPS_v1.01.xsd na produção, DPS_v1.02.xsd na produção restrita).
Quando o governo publicar versão nova, substitua a pasta inteira pelos arquivos do zip oficial e ajuste VERSAO_LEIAUTE em src/lib/nfse/tipos.ts.
