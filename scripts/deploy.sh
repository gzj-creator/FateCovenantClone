#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

usage() {
  cat <<'EOF'
Usage: scripts/deploy.sh --path DEPLOY_PATH --realm REALM_ID [--public-ip IPV4]

Create a realm, or replace its entire data directory with a fresh one if
that realm is already deployed at DEPLOY_PATH. Other realms keep their data
and continue serving. The first realm provides the shared SDK and list entry.

Run on Linux with systemd, Node.js >= 26, npm, rsync, and iproute2.
The deploying user needs write access to DEPLOY_PATH and sudo for systemd.
Set NODE_BIN to select a different Node.js executable.
The first deployment uses the source config's IPv4 unless --public-ip is set.
EOF
}

fail() { printf '[deploy] %s\n' "$*" >&2; exit 1; }
log() { printf '[deploy] %s\n' "$*" >&2; }
as_root() {
  if ((EUID == 0)); then "$@"; else sudo -n "$@"; fi
}

deploy_path=
realm_id=
public_ip=
while (($#)); do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --path|-p|--deploy-path) deploy_path=${2:?Missing deployment path} ;;
    --realm|-r|--realm-id) realm_id=${2:?Missing realm ID} ;;
    --public-ip) public_ip=${2:?Missing public IPv4} ;;
    *) fail "Unknown argument $1 (see --help)" ;;
  esac
  shift 2
done
[[ -n "$deploy_path" && "$deploy_path" != *[[:cntrl:]]* ]] || fail 'Specify a deployment path with --path.'
[[ "$realm_id" =~ ^[1-9][0-9]{0,9}$ ]] && ((realm_id <= 2147483647)) ||
  fail 'Specify a positive int32 realm ID with --realm.'

source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../personal-server" && pwd -P)
deploy_path=$(realpath -m -- "$deploy_path")
[[ "$deploy_path" != / && "$deploy_path" != *[[:cntrl:]]* ]] || fail 'Invalid deployment path.'
realm="$deploy_path/realms/$realm_id"
registry="$deploy_path/server-list.json"
[[ "$source_dir/" != "$realm/"* && "$deploy_path/" != "$source_dir/"* ]] ||
  fail 'The deployment path and the source must be separate.'

for tool in rsync ss flock systemctl systemd-escape; do
  command -v "$tool" >/dev/null || fail "Missing command $tool."
done
node=${NODE_BIN:-$(command -v node || true)}
node_supported() { [[ -x "$1" ]] && "$1" -e 'process.exit(+process.versions.node.split(".")[0] < 26 ? 1 : 0)'; }
if [[ -z "${NODE_BIN:-}" ]] && ! node_supported "$node"; then node=/opt/fate-covenant/node/bin/node; fi
node_supported "$node" || fail 'Node.js 26 or newer is required. Set NODE_BIN to its executable.'
node=$(realpath -- "$node")
export PATH="$(dirname -- "$node"):$PATH"
command -v npm >/dev/null || fail 'npm is required.'
as_root true || fail 'Run as an account with sudo access to install and start systemd units.'

service_user=$(id -un)
if ((EUID == 0)); then
  service_user=${SUDO_USER:-nobody}
  (umask 022; mkdir -p -- "$deploy_path")
fi
mkdir -p -- "$deploy_path"
[[ ! -L "$deploy_path/.deploy.lock" ]] || fail 'The deployment lock must be a regular file.'
exec {lock_fd}>>"$deploy_path/.deploy.lock"
flock "$lock_fd"
for target in "$deploy_path/realms" "$realm" "$registry"; do
  [[ ! -L "$target" ]] || fail "Refusing a symlink at $target."
done
if ((EUID == 0)); then
  (umask 022; mkdir -p -- "$deploy_path/realms")
else
  mkdir -p -- "$deploy_path/realms"
fi

scope=$(systemd-escape --path "$deploy_path")
unit="fate-covenant-realm-$realm_id@$scope.service"
unit_file="/etc/systemd/system/$unit"
fragment=$(systemctl show --property=FragmentPath --value "$unit")
[[ -z "$fragment" || "$fragment" == "$unit_file" ]] || fail "The systemd unit already exists at $fragment."

work=$(mktemp -d -- "$deploy_path/.deploy-XXXXXXXX")
staged="$work/realm"
changing=0
committed=0
was_active=0
was_enabled=0

rollback() {
  log "Restoring the previous deployment of realm $realm_id."
  if [[ -f "$unit_file" ]]; then as_root systemctl stop "$unit" || return; fi
  if [[ ! -d "$staged" && -d "$realm" ]]; then mv -T -- "$realm" "$work/failed" || return; fi
  if [[ -d "$work/previous" ]]; then mv -T -- "$work/previous" "$realm" || return; fi
  if [[ -f "$work/previous.service" ]]; then
    as_root install -m 0644 -- "$work/previous.service" "$unit_file" || return
  elif [[ -f "$unit_file" ]]; then
    as_root systemctl disable --quiet "$unit" || return
    as_root rm -- "$unit_file" || return
  fi
  as_root systemctl daemon-reload || return
  if [[ -f "$work/previous.service" && "$was_enabled" == 0 ]]; then
    as_root systemctl disable --quiet "$unit" || return
  fi
  if ((was_active)); then as_root systemctl start "$unit" || return; fi
}

finish() {
  local code=$?
  if ((changing && !committed)) && ! rollback; then
    log "Recovery did not complete. The previous deployment is in $work or $realm."
    exit 1
  fi
  find "$work" -xdev -depth -delete
  exit "$code"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p -- "$staged/release" "$staged/data"
rsync -a --safe-links \
  --exclude '.git' --exclude 'node_modules' --exclude '*.local-only.*' \
  --exclude '*.sqlite*' --exclude '*.log' --exclude 'backups' \
  "$source_dir/" "$staged/release/"
(cd -- "$staged/release" && npm ci --omit=dev --no-audit --no-fund --ignore-scripts)
helper="$staged/release/scripts/deploy-realm.mjs"
"$node" "$helper" prepare "$work" "$deploy_path" "$realm_id" "$service_user" "$public_ip"
"$node" "$helper" smoke "$work"

action=created
if [[ -d "$realm" ]]; then action=reset; fi
if [[ -f "$unit_file" ]]; then
  cp -- "$unit_file" "$work/previous.service"
  if systemctl is-active --quiet "$unit"; then was_active=1; fi
  if systemctl is-enabled --quiet "$unit"; then was_enabled=1; fi
fi
if ((EUID == 0)); then chown -R -- "$service_user" "$staged"; fi
chmod 0644 -- "$work/server-list.json"

changing=1
if [[ -f "$work/previous.service" ]]; then as_root systemctl stop "$unit"; fi
if [[ -d "$realm" ]]; then mv -T -- "$realm" "$work/previous"; fi
mv -T -- "$staged" "$realm"
as_root install -m 0644 -- "$work/realm.service" "$unit_file"
as_root systemctl daemon-reload
as_root systemctl start "$unit"
pid=$(systemctl show --property=MainPID --value "$unit")
[[ "$pid" =~ ^[1-9][0-9]*$ ]] || fail "$unit did not start."
"$node" "$realm/release/scripts/deploy-realm.mjs" ready "$realm/data" "$pid"
as_root systemctl enable --quiet "$unit"
mv -Tf -- "$work/server-list.json" "$registry"
committed=1

log "Realm $realm_id $action at $realm."
log "Active systemd service: $unit."
