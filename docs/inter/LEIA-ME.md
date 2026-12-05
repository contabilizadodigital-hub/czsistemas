# Banco Inter — especificação oficial

Arquivos baixados do Portal do Desenvolvedor Inter (developers.inter.co) em 05/12/2026, sem alteração:

- `swagger-cobranca-bolepix.yaml`: API Cobrança (Boleto com Pix) v3.
- `swagger-token.yaml`: Autenticação OAuth (`/oauth/v2/token`).
- `swagger-banking.yaml`: API Banking. A Central usa só `GET /banking/v2/saldo` (escopo `extrato.read`), para o saldo inicial da Projeção.

O código em `src/lib/inter/` segue estes arquivos, que prevalecem. Se o Inter mudar a API, atualize os arquivos e confira o código.

Pontos que vêm do guia do portal, não do YAML:
- Toda chamada usa o certificado da integração (`.crt` + `.key`, mTLS), junto com o token.
- O webhook do Inter exige um servidor HTTPS público que valide o certificado do Inter. Como a Central roda no computador do escritório, a consulta é feita por um botão ("Buscar pagamentos no Inter"), e não por webhook.
