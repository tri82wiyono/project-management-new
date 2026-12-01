#!/usr/bin/env bash
# Keep pm.banksumut.co.id routed to pm_app even after MIS2 WAF recreates.
# Lives outside the mismanajemen git tree; safe from `git reset --hard`.
set -euo pipefail

LOCK=/run/ensure-pm-waf-proxy.lock
exec 9>"$LOCK"
if ! flock -n 9; then
  exit 0
fi

LOG=/var/log/ensure-pm-waf-proxy.log
mkdir -p "$(dirname "$LOG")"
ts() { date -Is; }

overlay=/opt/pm-edge/docker-compose.edge.pm.yml
template=/opt/pm-edge/pm.conf.template
mis_root=/opt/mismanajemen
pm_overlay_flag="-f /opt/pm-edge/docker-compose.edge.pm.yml"

if [[ ! -f "$overlay" || ! -f "$template" ]]; then
  echo "$(ts) missing overlay/template" >>"$LOG"
  exit 1
fi

# Keep copies inside mismanajemen for discoverability (untracked / may be wiped).
cp -f "$overlay" "$mis_root/docker-compose.edge.pm.yml" 2>/dev/null || true
mkdir -p "$mis_root/deploy/edge/nginx"
cp -f "$template" "$mis_root/deploy/edge/nginx/pm.conf.template" 2>/dev/null || true

ensure_compose_uses_pm_overlay() {
  local file="$1"
  [[ -f "$file" ]] || return 0
  if grep -q "/opt/pm-edge/docker-compose.edge.pm.yml" "$file"; then
    return 0
  fi
  # Patch common COMPOSE=(docker compose ... -f docker-compose.edge.yml ...) lines.
  if grep -q 'docker-compose.edge.yml' "$file"; then
    sed -i \
      's|-f docker-compose.edge.yml|-f docker-compose.edge.yml -f /opt/pm-edge/docker-compose.edge.pm.yml|g' \
      "$file"
    echo "$(ts) patched $file to include PM WAF overlay" >>"$LOG"
  fi
}

ensure_compose_uses_pm_overlay "$mis_root/deploy/deploy-prod.sh"
ensure_compose_uses_pm_overlay "$mis_root/deploy/edge/issue-letsencrypt.sh"

# Stronger patch: re-assign COMPOSE after git reset inside deploy-prod.sh.
if [[ -f /usr/local/lib/pm-edge/patch_mis2_deploy_overlay.py ]]; then
  python3 /usr/local/lib/pm-edge/patch_mis2_deploy_overlay.py >>"$LOG" 2>&1 || true
elif [[ -f /opt/project-management-new/deploy/waf/patch_mis2_deploy_overlay.py ]]; then
  python3 /opt/project-management-new/deploy/waf/patch_mis2_deploy_overlay.py >>"$LOG" 2>&1 || true
fi

# Git hooks survive reset --hard; re-apply deploy patch + repair immediately after MIS2 pulls.
install_git_hooks() {
  local hook_dir="$mis_root/.git/hooks"
  [[ -d "$hook_dir" ]] || return 0
  local hook
  for hook in post-checkout post-merge post-rewrite; do
    local path="$hook_dir/$hook"
    if [[ -f "$path" ]] && grep -q "ensure-pm-waf-proxy.sh" "$path" 2>/dev/null; then
      continue
    fi
    cat >"$path" <<'HOOK'
#!/usr/bin/env bash
/usr/local/sbin/ensure-pm-waf-proxy.sh >/dev/null 2>&1 || true
HOOK
    chmod +x "$path"
    echo "$(ts) installed git hook $hook" >>"$LOG"
  done
}
install_git_hooks

# If WAF not running, nothing to route.
if ! docker inspect psr-waf >/dev/null 2>&1; then
  exit 0
fi

needs_fix=0
if ! docker exec psr-waf test -f /etc/nginx/conf.d/pm.conf 2>/dev/null; then
  needs_fix=1
fi

# Even if file exists, verify public routing is PM (not MIS2/psr-viewer).
health="$(curl -fsS --max-time 8 https://pm.banksumut.co.id/api/health 2>/dev/null || true)"
if ! grep -q 'Project Management' <<<"$health"; then
  needs_fix=1
fi

if [[ "$needs_fix" -eq 0 ]]; then
  exit 0
fi

echo "$(ts) repairing pm.banksumut.co.id proxy (health=${health:-none})" >>"$LOG"
cd "$mis_root"
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  -f docker-compose.edge.yml -f /opt/pm-edge/docker-compose.edge.pm.yml \
  --env-file .env up -d waf >>"$LOG" 2>&1

for _ in 1 2 3 4 5 6 8 10; do
  sleep 2
  if docker exec psr-waf test -f /etc/nginx/conf.d/pm.conf 2>/dev/null; then
    health2="$(curl -fsS --max-time 8 https://pm.banksumut.co.id/api/health 2>/dev/null || true)"
    if grep -q 'Project Management' <<<"$health2"; then
      echo "$(ts) repair ok: $health2" >>"$LOG"
      exit 0
    fi
  fi
done
echo "$(ts) repair attempted but health still wrong" >>"$LOG"
exit 1
