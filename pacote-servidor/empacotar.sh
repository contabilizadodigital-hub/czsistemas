#!/usr/bin/env bash
# Pack completo para usar a Central na internet (programa para servidor + portal + segurança + código-fonte).
# Uso, depois do pacote do Windows (usa o mesmo programa pronto):  npm run pacote:windows && npm run pacote:servidor
set -euo pipefail
cd "$(dirname "$0")/.."
RAIZ=$(pwd); AQUI="$RAIZ/pacote-servidor"; SAIDA="$AQUI/dist"; P="$SAIDA/Central-no-Portal"
PRONTO="$RAIZ/pacote-windows/dist/Central do Escritorio/app/central"
[ -f "$PRONTO/server.js" ] || { echo "ERRO: rode antes o pacote do Windows" >&2; exit 1; }
V=$(node -p 'require("./package.json").version'); [ "$(node -p 'require(process.argv[1]).version' "$PRONTO/package.json")" = "$V" ] || { echo "ERRO: o programa pronto é de outra versão" >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "ERRO: há mudanças sem commit (o código-fonte iria diferente do programa)" >&2; exit 1; }
rm -rf "$SAIDA"; mkdir -p "$P/1-central/dados" "$P/2-portal/api" "$P/3-seguranca" "$P/4-codigo-fonte"
crlf() { sed 's/\r$//; s/$/\r/' "$1" > "$2"; }

cp -r "$PRONTO" "$P/1-central/central"
npx --yes esbuild@0.25.10 scripts/servidor.ts --bundle --platform=node --target=node22 --format=cjs --outfile="$P/1-central/servidor.cjs" --log-level=warning
printf '{"name":"central-escritorio","version":"%s","private":true,"main":"servidor.cjs","scripts":{"start":"node --no-warnings servidor.cjs"},"engines":{"node":">=22"}}\n' "$V" > "$P/1-central/package.json"
cp "$AQUI/central/dados/servidor.env.exemplo" "$P/1-central/dados/"
mkdir -p "$P/1-central/dados/trazer"; crlf "$AQUI/central/dados/trazer/COLOQUE-AQUI.txt" "$P/1-central/dados/trazer/COLOQUE-AQUI.txt"
cp -r "$AQUI/central/vps" "$P/1-central/vps"

for f in central-escritorio.php central-links-api.php central-links.php link.php documentos-br.php pix-br.php; do cp "site/api/$f" "$P/2-portal/api/"; done
cp "$AQUI/portal/botao-menu-admin.html" "$P/2-portal/"; crlf "$AQUI/portal/LEIA-ME.txt" "$P/2-portal/LEIA-ME.txt"
for f in "$AQUI"/seguranca/*.txt; do crlf "$f" "$P/3-seguranca/$(basename "$f")"; done
crlf "$AQUI/LEIA-PRIMEIRO.txt" "$P/LEIA-PRIMEIRO.txt"; cp "$AQUI/PARA-QUEM-CUIDA-DO-PORTAL.md" "$P/"

# código-fonte sem os arquivos do site que o Portal já tem em versão própria e mais nova
git archive HEAD -- . ':(exclude)site/admin.html' ':(exclude)site/.htaccess' ':(exclude)site/api/central.php' ':(exclude)site/api/central-guard.php' | tar -x -C "$P/4-codigo-fonte"
# se for parar no site por engano, ninguém baixa nada
for d in "" /1-central /1-central/dados /2-portal /3-seguranca /4-codigo-fonte; do cp "$AQUI/negar.htaccess" "$P$d/.htaccess"; done

# trava: nenhum dado nem segredo do escritório
if find "$P" -type f | grep -E '\.(db|sqlite|czbak|pfx|p12|key|crt|pem)(-wal|-shm)?$|/(config|servidor)\.env$|/\.env(\.local)?$|\.chave-nfse$|/central-config\.php$|/api/config\.php$|/senha\.txt$'; then echo "ERRO: o pack levaria dados ou segredos" >&2; exit 1; fi
achou=0; grep -rlE --exclude-dir=node_modules -e '-----BEGIN (RSA |EC |ENCRYPTED )?PRIVATE KEY-----[[:space:]]*(\\n)?[A-Za-z0-9+/=]{40}|MII[A-Za-z0-9+/]{200}' "$P" || achou=$?
[ "$achou" = 0 ] && { echo "ERRO: chave privada ou certificado no pack" >&2; exit 1; }
[ "$achou" = 1 ] || { echo "ERRO: a conferência de segredos não rodou" >&2; exit 1; }

( cd "$P" && { echo "Tamanho (bytes) e SHA-256. Versão $V. A pasta central tem milhares de arquivos: aqui vão os principais."; echo
  for f in 1-central/servidor.cjs 1-central/central/server.js 2-portal/api/*.php 3-seguranca/*.txt; do printf '%9s  %s  %s\n' "$(wc -c < "$f")" "$(sha256sum "$f" | cut -c1-64)" "$f"; done; } | sed 's/$/\r/' > CONFERIR.txt )
( cd "$SAIDA" && zip -qr -9 "Central-no-Portal-Pack-Completo.zip" "Central-no-Portal" )
ls -lh "$SAIDA"/*.zip
