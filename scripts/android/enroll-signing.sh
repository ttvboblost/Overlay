#!/usr/bin/env bash
# Execute pelo Termux no próprio Android. A chave nunca é impressa nem enviada pelo chat.
set +x
set -euo pipefail
umask 077
export LC_ALL=C
readonly repo=ttvboblost/Overlay env_name=studio-android-signing alias_name=bob-lost-studio
readonly key_dir="$HOME/.bob-lost-studio-signing"
readonly key="$key_dir/release.p12"
readonly backup="$HOME/storage/downloads/bob-lost-studio-release.p12"
die() { printf '%s\n' "$*" >&2; exit 1; }
[[ $# == 1 && ( $1 == preparar || $1 == preparar-local || $1 == cadastrar ) ]] || die "Uso: bash enroll-signing.sh preparar|preparar-local|cadastrar"
command -v keytool >/dev/null || die "No Termux: pkg install openjdk-21"
[[ -t 0 ]] || die "Abra o terminal do próprio aparelho para digitar a senha."
read_password() {
  read -rsp 'Senha da chave (não aparece na tela): ' BOB_STORE_PASSWORD
  printf '\n'
  [[ ${#BOB_STORE_PASSWORD} -ge 20 ]] || die "Use uma senha forte, com pelo menos 20 caracteres, guardada no seu cofre."
  export BOB_STORE_PASSWORD
}
fp() {
  keytool -exportcert -storetype PKCS12 -keystore "$1" -alias "$alias_name" \
    -storepass:env BOB_STORE_PASSWORD | sha256sum | cut -d' ' -f1
}
enroll_exports() {
  gh secret set "$1" --repo "$repo" --env "$env_name"
}
if [[ $1 == preparar || $1 == preparar-local ]]; then
  if [[ $1 == preparar ]]; then
    [[ -d "${backup%/*}" ]] || die "No Termux: termux-setup-storage. Depois permita o acesso a arquivos."
  fi
  [[ ! -e "$key" && ! -e "$backup" ]] || die "Já existe uma chave ou uma cópia. Pare para não substituir a identidade do app."
  read_password
  read -rsp 'Repita a senha: ' confirmation
  printf '\n'
  [[ "$confirmation" == "$BOB_STORE_PASSWORD" ]] || die "As senhas não conferem."
  unset confirmation
  mkdir -p -- "$key_dir"
  keytool -genkeypair -storetype PKCS12 -keystore "$key" -alias "$alias_name" \
    -dname 'CN=Bob Lost Studio Android Release' -keyalg RSA -keysize 3072 -validity 10950 \
    -storepass:env BOB_STORE_PASSWORD -noprompt
  original_fp=$(fp "$key")
  [[ $original_fp =~ ^[0-9a-f]{64}$ ]] || die "Não foi possível conferir a chave criada. Não apague o arquivo."
  if [[ $1 == preparar-local ]]; then
    unset BOB_STORE_PASSWORD
    printf '%s\n' 'Chave criada no Termux. Para baixar uma cópia só neste celular, rode: python backup-local.py'
    exit 0
  fi
  (set -o noclobber; cat "$key" > "$backup")
  backup_fp=$(fp "$backup")
  [[ $original_fp =~ ^[0-9a-f]{64}$ && $original_fp == "$backup_fp" ]] || die "A cópia não confere. Preserve a chave original."
  unset BOB_STORE_PASSWORD
  printf '%s\n' 'Chave criada. Nos Arquivos do Android, guarde Downloads/bob-lost-studio-release.p12 num cofre privado ou em outro armazenamento pessoal.' \
    'Guarde a senha separadamente. GitHub ainda não recebeu nada. Não desinstale o Termux antes do backup.'
  exit 0
fi
command -v gh >/dev/null || die "No Termux: pkg install gh"
[[ -f "$key" ]] || die "A chave local não foi encontrada. Não crie outra se já tiver lançado o app."
unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN
export GH_HOST=github.com
[[ $(gh api user --jq .login) == ttvboblost ]] || die "Entre no GitHub CLI com ttvboblost."
[[ $(gh api "repos/$repo/environments/$env_name" --jq '
  . as $e | .deployment_branch_policy.custom_branch_policies == true and
  any($e.protection_rules[]; (.type == "required_reviewers" and any(.reviewers[]; .reviewer.login == "ttvboblost")))
') == true ]] || die "O ambiente não confirma a proteção esperada. Nada foi enviado."
[[ $(gh api "repos/$repo/environments/$env_name/deployment-branch-policies" --jq '
  .total_count == 1 and .branch_policies[0].name == "main" and .branch_policies[0].type == "branch"
') == true ]] || die "O ambiente não está restrito só à main. Nada foi enviado."
secret_names=$(gh secret list --repo "$repo" --env "$env_name" --json name --jq '.[] | select(.name | startswith("STUDIO_ANDROID_")) | .name')
[[ -z "$secret_names" ]] ||
  die "Já existem secrets de assinatura. Nada foi substituído."
var_names=$(gh variable list --repo "$repo" --env "$env_name" --json name --jq '.[] | select(.name == "STUDIO_ANDROID_CERT_SHA256" or .name == "STUDIO_ANDROID_KEY_ALIAS") | .name')
[[ -z "$var_names" ]] ||
  die "Já existe uma identidade cadastrada. Nada foi substituído."
read -rp 'Você guardou a cópia privada fora do celular e a senha separadamente? Digite SIM para cadastrar: ' backed_up
[[ "$backed_up" == SIM ]] || die "Cadastro cancelado. Guarde primeiro a cópia."
read_password
fingerprint=$(fp "$key")
[[ $fingerprint =~ ^[0-9a-f]{64}$ ]] || die "Não foi possível ler o certificado da chave."
# Credenciais só entram por stdin; gh as cifra localmente para o ambiente protegido no GitHub.
# Não cria tag, release, deploy ou execução de workflow.
printf '%s' "$BOB_STORE_PASSWORD" | enroll_exports STUDIO_ANDROID_KEYSTORE_PASSWORD
printf '%s' "$BOB_STORE_PASSWORD" | enroll_exports STUDIO_ANDROID_KEY_PASSWORD
unset BOB_STORE_PASSWORD
base64 < "$key" | tr -d '\r\n' | enroll_exports STUDIO_ANDROID_KEYSTORE_BASE64
gh variable set STUDIO_ANDROID_KEY_ALIAS --repo "$repo" --env "$env_name" --body "$alias_name"
gh variable set STUDIO_ANDROID_CERT_SHA256 --repo "$repo" --env "$env_name" --body "$fingerprint"
printf '%s\n' 'Assinatura cadastrada. Nada publicado. Informe apenas que concluiu, sem anexar arquivos nem senha.'
