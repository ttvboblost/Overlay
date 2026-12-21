#!/usr/bin/env bash
# Signs an already built, unsigned Studio APK. Never use the official key in CI tests.
set -euo pipefail
export LC_ALL=C
umask 077
die() { printf '%s\n' "$*" >&2; exit 1; }
[[ $# == 2 ]] || die 'Uso: sign-release.sh APK_SEM_ASSINATURA DIRETÓRIO_DE_SAÍDA_NOVO'
[[ -f $1 && ! -e $2 ]] || die 'APK ausente ou destino já existente.'
: "${BLS_ANDROID_BUILD_TOOLS:?Defina o caminho do Android Build Tools.}"
: "${BLS_ANDROID_KEYSTORE:?Keystore ausente.}"
: "${BLS_ANDROID_KEYSTORE_PASSWORD:?Senha do keystore ausente.}"
: "${BLS_ANDROID_KEY_PASSWORD:?Senha da chave ausente.}"
: "${BLS_ANDROID_KEY_ALIAS:?Alias ausente.}"
: "${BLS_ANDROID_CERT_SHA256:?Impressão digital do certificado ausente.}"
: "${BLS_VERSION_CODE:?Código de versão ausente.}"
: "${BLS_VERSION_NAME:?Nome de versão ausente.}"
: "${BLS_LAST_RELEASE_CODE:?Código da última versão ausente (0 apenas no primeiro lançamento).}"
[[ $BLS_VERSION_CODE =~ ^[1-9][0-9]{0,9}$ && $BLS_LAST_RELEASE_CODE =~ ^(0|[1-9][0-9]{0,9})$ ]] || die 'Código de versão inválido.'
(( BLS_VERSION_CODE <= 2100000000 && BLS_VERSION_CODE > BLS_LAST_RELEASE_CODE )) || die 'A versão deve superar a última versão distribuída.'
[[ $BLS_VERSION_NAME =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && ${#BLS_VERSION_NAME} -le 64 ]] || die 'Formato de versão inválido.'
expected="${BLS_ANDROID_CERT_SHA256,,}"
[[ $expected =~ ^[0-9a-f]{64}$ ]] || die 'Use o SHA-256 do certificado com 64 caracteres hexadecimais, sem dois-pontos.'
sdk=$BLS_ANDROID_BUILD_TOOLS
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
if "$sdk/apksigner" verify "$1" >/dev/null 2>&1; then die 'O APK de entrada já está assinado.'; fi
verify_identity() {
  "$sdk/aapt" dump badging "$1" > "$tmp/badging"
  grep -Fq "package: name='com.boblost.studio' versionCode='$BLS_VERSION_CODE' versionName='$BLS_VERSION_NAME'" "$tmp/badging" || die 'Pacote ou versão não corresponde ao Studio oficial.'
  if grep -Eq '^(application-debuggable|uses-permission: name=.android.permission.REQUEST_INSTALL_PACKAGES.)' "$tmp/badging"; then die 'APK de depuração ou permissão de instalação inesperada.'; fi
}
verify_identity "$1"
"$sdk/zipalign" -P 16 -f 4 "$1" "$tmp/aligned.apk"
"$sdk/apksigner" sign --ks "$BLS_ANDROID_KEYSTORE" --ks-key-alias "$BLS_ANDROID_KEY_ALIAS" \
  --ks-pass env:BLS_ANDROID_KEYSTORE_PASSWORD --key-pass env:BLS_ANDROID_KEY_PASSWORD \
  --out "$tmp/BOB-LOST-STUDIO.apk" "$tmp/aligned.apk"
"$sdk/zipalign" -c -P 16 4 "$tmp/BOB-LOST-STUDIO.apk"
"$sdk/apksigner" verify --verbose --print-certs "$tmp/BOB-LOST-STUDIO.apk" > "$tmp/verify"
awk -v fp="$expected" '
  /^Signer #[0-9]+ certificate SHA-256 digest:/ { seen++; if ($NF == fp) match_cert++ }
  /^Verified using v2 scheme .*: true$/ { v2++ }
  END { exit !(seen == 1 && match_cert == 1 && v2 == 1) }
' "$tmp/verify" || die 'Certificado de lançamento não confere ou assinatura v2 ausente.'
verify_identity "$tmp/BOB-LOST-STUDIO.apk"
mkdir -- "$2"
install -m 0644 "$tmp/BOB-LOST-STUDIO.apk" "$2/BOB-LOST-STUDIO.apk"
(cd "$2" && sha256sum BOB-LOST-STUDIO.apk > SHA256SUMS)
printf 'Verificado: com.boblost.studio %s (%s).\n' "$BLS_VERSION_NAME" "$BLS_VERSION_CODE"
