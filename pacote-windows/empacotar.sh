#!/usr/bin/env bash
# Monta o pacote para Windows: "Central do Escritório.exe" + Node + Central + ZapFlow, e o zip para o site.
# Uso (Linux, na raiz do repositório):  npm run pacote:windows
# Requer: Node 22, npm, zip, x86_64-w64-mingw32-gcc (apt install gcc-mingw-w64-x86-64).
set -euo pipefail
cd "$(dirname "$0")/.."
RAIZ=$(pwd)
NODE_VERSAO=${NODE_VERSAO:-v22.23.5}
SAIDA="$RAIZ/pacote-windows/dist"
PKG="$SAIDA/Central do Escritorio"
CACHE="$RAIZ/pacote-windows/.cache"

echo "==> limpando saída"
mkdir -p "$SAIDA" "$CACHE"
find "$SAIDA" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
mkdir -p "$PKG/app" "$PKG/node"

echo "==> Central (Next.js standalone)"
BUILD_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1 npx next build > "$CACHE/build-central.log" 2>&1 || { tail -30 "$CACHE/build-central.log"; exit 1; }
cp -r .next/standalone "$PKG/app/central"
mkdir -p "$PKG/app/central/.next"
cp -r .next/static "$PKG/app/central/.next/static"
[ -d public ] && cp -r public "$PKG/app/central/public" || true
# versão e data deste pacote (Configurações › Diagnóstico e o atualizador leem daqui)
node -e 'const v=require("./package.json").version;process.stdout.write(JSON.stringify({versao:v,data:new Date().toISOString()}))' > "$PKG/app/central/versao.json"
# não levar o banco de desenvolvimento nem binários de imagem do Linux
find "$PKG/app/central" -maxdepth 2 \( -name 'data' -o -name '*.db' -o -name '.env*' \) -prune -exec rm -rf {} + 2>/dev/null || true
find "$PKG/app/central/node_modules" -maxdepth 2 -type d -name 'sharp-linux*' -prune -exec rm -rf {} + 2>/dev/null || true
find "$PKG/app/central/node_modules/@img" -maxdepth 1 -type d -name '*linux*' -prune -exec rm -rf {} + 2>/dev/null || true
# pdf.js (guias) só lê texto: o canvas nativo (opcional, binário do Linux) não vai no pacote
rm -rf "$PKG/app/central/node_modules/@napi-rs" 2>/dev/null || true
# o build standalone substitui o build normal: refaz o normal para o npm start continuar funcionando
NEXT_TELEMETRY_DISABLED=1 npx next build > "$CACHE/build-central-normal.log" 2>&1 || true

echo "==> ZapFlow"
( cd zapflow && npm run build > "$CACHE/build-zapflow.log" 2>&1 )
mkdir -p "$PKG/app/zapflow"
cp -r zapflow/server zapflow/dist zapflow/public zapflow/package.json zapflow/package-lock.json zapflow/LICENSE "$PKG/app/zapflow/"
( cd "$PKG/app/zapflow" && npm ci --omit=dev --os=win32 --cpu=x64 --ignore-scripts --no-audit --no-fund > "$CACHE/npm-zapflow.log" 2>&1 )
# bibliotecas só da tela (já estão compiladas em dist/): o servidor não usa
( cd "$PKG/app/zapflow/node_modules" && rm -rf react react-dom lucide-react @xyflow @types scheduler )

echo "==> iniciador"
npx --yes esbuild@0.25.10 scripts/iniciar-pacote.ts --bundle --platform=node --target=node22 --format=cjs \
  --outfile="$PKG/app/iniciar.cjs" --log-level=warning
npx --yes esbuild@0.25.10 scripts/redefinir-senha-admin.ts --bundle --platform=node --target=node22 --format=cjs \
  --outfile="$PKG/app/redefinir-senha-admin.cjs" --log-level=warning

echo "==> Node.js $NODE_VERSAO para Windows"
ZIPNODE="$CACHE/node-$NODE_VERSAO-win-x64.zip"
if [ ! -f "$ZIPNODE" ]; then
  curl -fsSL -o "$ZIPNODE" "https://nodejs.org/dist/$NODE_VERSAO/node-$NODE_VERSAO-win-x64.zip"
  curl -fsSL -o "$CACHE/SHASUMS256.txt" "https://nodejs.org/dist/$NODE_VERSAO/SHASUMS256.txt"
  ( cd "$CACHE" && grep " node-$NODE_VERSAO-win-x64.zip\$" SHASUMS256.txt | sha256sum -c - )
fi
unzip -q -j -o "$ZIPNODE" "node-$NODE_VERSAO-win-x64/node.exe" "node-$NODE_VERSAO-win-x64/LICENSE" -d "$PKG/node"

echo "==> Central do Escritório.exe"
( cd pacote-windows && x86_64-w64-mingw32-windres recursos.rc -O coff -o "$CACHE/recursos.o" \
  && x86_64-w64-mingw32-gcc -O2 -municode -mconsole -o "$PKG/Central do Escritorio.exe" lancador.c "$CACHE/recursos.o" -s )
cp pacote-windows/LEIA-ME.txt "$PKG/LEIA-ME.txt"
cp pacote-windows/Redefinir-senha-admin.bat "$PKG/Redefinir-senha-admin.bat"
cp pacote-windows/COMO-HOMOLOGAR.txt "$PKG/COMO-HOMOLOGAR.txt"
# Para o site: SÓ arquivos novos ou idênticos aos que já estão no ar.
# Nunca: api/central.php, api/central-escritorio.php, api/central-guard.php, api/config.php, admin.html, .htaccess, painel/
# (o site tem versões próprias e mais novas desses). Lista fechada: arquivo novo só entra se for colocado aqui.
SITE_ARQS="api/central-links-api.php api/central-links.php api/link.php api/central-config.exemplo.php api/whatsapp-webhook.php api/zapflow-config.exemplo.php api/documentos-br.php api/pix-br.php whatsapp-cadastro/index.html whatsapp-cadastro/.htaccess LEIA-ME.md"
mkdir -p "$PKG/subir-no-site/api" "$PKG/subir-no-site/whatsapp-cadastro"
for f in $SITE_ARQS; do cp "site/$f" "$PKG/subir-no-site/$f"; done
( cd "$PKG/subir-no-site" && {
    echo "Confira antes de enviar: tamanho (bytes) e SHA-256 de cada arquivo deste pacote."
    echo "Se o arquivo já existe no site com tamanho diferente e não está nesta lista, NÃO substitua."
    echo
    for f in $SITE_ARQS; do printf '%8s  %s  %s\n' "$(wc -c < "$f")" "$(sha256sum "$f" | cut -c1-64)" "$f"; done
  } > CONFERIR.txt )

echo "==> zips"
( cd "$SAIDA" && zip -qr -9 "Central-do-Escritorio-Windows.zip" "Central do Escritorio" )
# Atualização: só programa (app, node, .exe e textos). Nunca a pasta dados\ (banco, config.env, ZapFlow, backups).
rm -f "$SAIDA/Atualizacao-Central-do-Escritorio.zip"
( cd "$SAIDA" && zip -qr -9 "Atualizacao-Central-do-Escritorio.zip" \
    "Central do Escritorio/app" "Central do Escritorio/node" "Central do Escritorio/Central do Escritorio.exe" \
    "Central do Escritorio/LEIA-ME.txt" "Central do Escritorio/Redefinir-senha-admin.bat" "Central do Escritorio/COMO-HOMOLOGAR.txt" )
if unzip -Z1 "$SAIDA/Atualizacao-Central-do-Escritorio.zip" | grep -E '^Central do Escritorio/dados/|\.db$|config\.env$|crm\.sqlite|\.secret\.key$'; then
  echo "ERRO: a atualização levaria dados do escritório" >&2; exit 1
fi
rm -f "$SAIDA/subir-no-site.zip"
( cd "$PKG/subir-no-site" && zip -qr -9 "$SAIDA/subir-no-site.zip" $SITE_ARQS CONFERIR.txt )
# trava: o zip do site não pode ter arquivos que o site já tem em versão própria
if unzip -Z1 "$SAIDA/subir-no-site.zip" | grep -E '(^|/)(central\.php|central-escritorio\.php|central-guard\.php|config\.php|admin\.html)$|^(api/)?\.htaccess$|^painel/'; then
  echo "ERRO: subir-no-site.zip tem arquivo que sobrescreveria o site" >&2; exit 1
fi
ls -lh "$SAIDA"/*.zip
