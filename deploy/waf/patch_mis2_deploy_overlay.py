#!/usr/bin/env python3
"""Host-side helper: keep MIS2 deploy-prod.sh routing PM via WAF overlay."""

from __future__ import annotations

from pathlib import Path

DEPLOY = Path("/opt/mismanajemen/deploy/deploy-prod.sh")
ENSURE = Path("/usr/local/sbin/ensure-pm-waf-proxy.sh")
MARKER = "# PM edge overlay (host-managed; do not remove)"
COMPOSE = (
    "COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml "
    "-f docker-compose.edge.yml -f /opt/pm-edge/docker-compose.edge.pm.yml "
    "--env-file .env)"
)
RESET_LINE = 'git reset --hard "origin/$BRANCH" >>"$LOG_FILE" 2>&1\n'


def patch_deploy_prod() -> list[str]:
    notes: list[str] = []
    if not DEPLOY.exists():
        return ["deploy-prod.sh missing"]
    text = DEPLOY.read_text()
    original = text

    # Top-level COMPOSE should include overlay.
    if "docker-compose.edge.yml --env-file" in text and "/opt/pm-edge/docker-compose.edge.pm.yml" not in text.split("COMPOSE=", 1)[-1].splitlines()[0]:
        text = text.replace(
            "-f docker-compose.edge.yml --env-file .env)",
            "-f docker-compose.edge.yml -f /opt/pm-edge/docker-compose.edge.pm.yml --env-file .env)",
            1,
        )
        notes.append("patched top-level COMPOSE")

    # Re-assign COMPOSE after git reset so the in-memory array used by up -d
    # still includes the PM overlay even if an earlier assignment was stale.
    if MARKER not in text and RESET_LINE in text:
        text = text.replace(
            RESET_LINE,
            RESET_LINE + f"\n{MARKER}\n{COMPOSE}\n",
            1,
        )
        notes.append("injected post-reset COMPOSE")

    if text != original:
        DEPLOY.write_text(text)
    elif not notes:
        notes.append("deploy-prod.sh already ok")
    return notes


def patch_ensure_script() -> list[str]:
    notes: list[str] = []
    if not ENSURE.exists():
        return ["ensure script missing"]
    text = ENSURE.read_text()
    if "patch_mis2_deploy_overlay.py" in text or "PM edge overlay (host-managed" in text and "ensure_deploy_prod_reassigns" in text:
        return ["ensure script already references overlay inject"]

    hook = '''
# Keep MIS2 deploy-prod.sh COMPOSE including PM overlay (survives until next reset).
if [[ -f /opt/project-management-new/deploy/waf/patch_mis2_deploy_overlay.py ]]; then
  python3 /opt/project-management-new/deploy/waf/patch_mis2_deploy_overlay.py >>"$LOG" 2>&1 || true
elif [[ -f /usr/local/lib/pm-edge/patch_mis2_deploy_overlay.py ]]; then
  python3 /usr/local/lib/pm-edge/patch_mis2_deploy_overlay.py >>"$LOG" 2>&1 || true
fi
'''
    anchor = 'ensure_compose_uses_pm_overlay "$mis_root/deploy/edge/issue-letsencrypt.sh"\n'
    if anchor not in text:
        return ["ensure anchor missing"]
    if "patch_mis2_deploy_overlay.py" in text:
        return ["ensure already calls patch helper"]
    ENSURE.write_text(text.replace(anchor, anchor + hook, 1))
    notes.append("ensure script now calls patch helper")
    return notes


def main() -> None:
    for note in patch_deploy_prod():
        print(note)
    for note in patch_ensure_script():
        print(note)


if __name__ == "__main__":
    main()
