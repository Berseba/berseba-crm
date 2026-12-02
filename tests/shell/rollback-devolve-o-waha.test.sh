#!/usr/bin/env bash
# O rollback de versão do kit (`armar_rollback_de_versao` / `restaurar_versao_anterior`)
# tem de devolver também o pin do WAHA. `gravar_imagens` migra `WAHA_IMAGE` do pin
# anterior do kit para o atual, e sem `WAHA_IMAGE` em `CHAVES_DE_VERSAO` a volta de
# uma atualização que falha depois disso deixava o `.env` na 2026.10.1.
#
#   bash tests/shell/rollback-devolve-o-waha.test.sh
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMMON="$ROOT/hostgator-setup-kit/_common.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fail=0
ok()  { printf '✓ %s\n' "$1"; }
nao() { printf '✗ %s (esperado: %s; veio: %s)\n' "$1" "$2" "$3"; fail=1; }

# Roda um cenário num subshell com o `_common.sh` carregado como `update.sh`
# (o nome que a guarda de arquitetura confere), em x86_64.
cenario() {  # cenario <nome> <conteúdo do .env> <corpo do cenário>
  local nome="$1" env="$2" corpo="$3" dir="$TMP/$1"
  mkdir -p "$dir/bin"
  printf '#!/usr/bin/env bash\nprintf "x86_64\\n"\n' > "$dir/bin/uname"; chmod +x "$dir/bin/uname"
  printf '%s\n' "$env" > "$dir/.env"
  cat > "$dir/update.sh" <<SH
#!/usr/bin/env bash
. "$COMMON"
cd "$dir"
$corpo
SH
  PATH="$dir/bin:$PATH" bash "$dir/update.sh" 2>&1
}

NOVA="$(bash -c '. "$1"; printf "%s/waha-noweb:2026.10.1-p1" "$IMG_NS"' _ "$COMMON")"

BASE='APP_IMAGE=ghcr.io/x/app:0.8.0
APP_PULL_POLICY=missing
WORKER_IMAGE=ghcr.io/x/worker:0.8.0
WORKER_PULL_POLICY=missing
SCHEDULER_IMAGE=ghcr.io/x/scheduler:0.8.0
SCHEDULER_PULL_POLICY=missing
VOICE_AGENT_IMAGE=ghcr.io/x/voice:0.8.0
VOICE_AGENT_PULL_POLICY=missing'

# Cada pin antigo do kit migra para a imagem corrigida e o rollback devolve o
# pin anterior, no arquivo e no ambiente exportado (x86 e ARM64, 7.2 e 10.1).
n=0
for antigo in devlikeapro/waha:latest-2026.7.2 devlikeapro/waha:noweb-arm-2026.7.2 devlikeapro/waha:latest-2026.10.1 devlikeapro/waha:noweb-arm-2026.10.1; do
  n=$((n+1))
  echo "── 1.$n — pin $antigo: migra e o rollback devolve (arquivo e ambiente)"
  out="$(cenario "c1$n" "$BASE
WAHA_IMAGE=$antigo" '
export WAHA_IMAGE='"$antigo"'
armar_rollback_de_versao .env
gravar_imagens .env 0.9.0 >/dev/null
printf "DEPOIS_GRAVAR=%s\n" "$(sed -n "s/^WAHA_IMAGE=//p" .env)"
restaurar_versao_anterior
printf "ARQUIVO=%s\n" "$(sed -n "s/^WAHA_IMAGE=//p" .env)"
printf "AMBIENTE=%s\n" "${WAHA_IMAGE:-}"
printf "APP=%s\n" "$(sed -n "s/^APP_IMAGE=//p" .env)"')"
  printf '%s\n' "$out" | grep -qxF "DEPOIS_GRAVAR=$NOVA" \
    && ok "gravar_imagens migrou para a imagem corrigida" || nao "migração" "$NOVA" "$out"
  printf '%s\n' "$out" | grep -qxF "ARQUIVO=$antigo" \
    && ok "o .env voltou para $antigo" || nao ".env" "$antigo" "$out"
  printf '%s\n' "$out" | grep -qxF "AMBIENTE=$antigo" \
    && ok "o ambiente exportado voltou para $antigo" || nao "ambiente" "$antigo" "$out"
  printf '%s\n' "$out" | grep -q '^APP=ghcr.io/x/app:0.8.0$' \
    && ok "os pins do CRM continuam voltando" || nao "APP_IMAGE" "0.8.0" "$out"
done

echo "── 2 — WAHA_IMAGE ausente continua ausente depois do rollback"
out="$(cenario c2 "$BASE" '
unset WAHA_IMAGE
armar_rollback_de_versao .env
set_env_var .env WAHA_IMAGE "'$NOVA'"
export WAHA_IMAGE="'$NOVA'"
restaurar_versao_anterior
printf "LINHAS=%s\n" "$(grep -c "^WAHA_IMAGE=" .env)"
printf "AMBIENTE=[%s]\n" "${WAHA_IMAGE:-}"')"
printf '%s\n' "$out" | grep -q '^LINHAS=0$' && ok "sem linha WAHA_IMAGE no .env" || nao "linha ausente" "0" "$out"
printf '%s\n' "$out" | grep -q '^AMBIENTE=\[\]$' && ok "variável desexportada" || nao "ambiente ausente" "[]" "$out"

echo "── 3 — fixar por digest: valor com @sha256 não é migrado"
D='devlikeapro/waha:latest-2026.7.2@sha256:0000000000000000000000000000000000000000000000000000000000000000'
out="$(cenario c3 "$BASE
WAHA_IMAGE=$D" '
gravar_imagens .env 0.9.0 >/dev/null
printf "ARQUIVO=%s\n" "$(sed -n "s/^WAHA_IMAGE=//p" .env)"
waha_pin_anterior_do_kit "'"$D"'" && echo PIN_ANTERIOR=sim || echo PIN_ANTERIOR=nao')"
printf '%s\n' "$out" | grep -qF "ARQUIVO=$D" && ok "o digest ficou no .env após gravar_imagens" || nao "digest preservado" "$D" "$out"
printf '%s\n' "$out" | grep -q '^PIN_ANTERIOR=nao$' && ok "waha_pin_anterior_do_kit não casa com o digest" || nao "pin anterior" "nao" "$out"

[ "$fail" -eq 0 ] && echo "OK" || { echo "FALHOU"; exit 1; }
