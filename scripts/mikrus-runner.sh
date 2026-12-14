#!/usr/bin/env bash
# Installs this repository's self-hosted GitHub Actions runner on the Mikrus
# server, next to Planner's (docs/RELEASING.md). Run as root on ted144:
#
#   bash mikrus-runner.sh <registration-token>
#
# The token comes from GitHub (Settings -> Actions -> Runners -> New runner,
# or `gh api -X POST repos/JabluszkoPL/taskbook/actions/runners/registration-token`)
# and is valid for one hour. Safe to re-run: it replaces the runner.
set -euo pipefail

TOKEN="${1:?usage: mikrus-runner.sh <registration-token>}"
REPO_URL="https://github.com/JabluszkoPL/taskbook"
RUNNER_USER="taskbook-ci"
RUNNER_NAME="mikrus-ted144-taskbook"
LABELS="mikrus,taskbook"
DIR="/home/$RUNNER_USER/actions-runner"

[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }

# Unprivileged account: no sudo, no docker group.
id "$RUNNER_USER" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$RUNNER_USER"

if [ -f "$DIR/svc.sh" ] && [ -f "$DIR/.service" ]; then
  (cd "$DIR" && ./svc.sh stop || true; ./svc.sh uninstall || true)
fi

VERSION="$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest \
  | sed -n -E 's/.*"tag_name": *"v([^"]+)".*/\1/p' | head -n1)"
[ -n "$VERSION" ] || { echo "Could not read the latest runner version." >&2; exit 1; }

su - "$RUNNER_USER" -s /bin/bash -c "
  set -euo pipefail
  mkdir -p '$DIR' && cd '$DIR'
  if [ ! -x ./config.sh ] || [ \"\$(cat .runner-version 2>/dev/null)\" != '$VERSION' ]; then
    curl -fsSLo runner.tgz 'https://github.com/actions/runner/releases/download/v$VERSION/actions-runner-linux-x64-$VERSION.tar.gz'
    tar xzf runner.tgz && rm runner.tgz && echo '$VERSION' > .runner-version
  fi
  rm -f .runner .credentials .credentials_rsaparams
  ./config.sh --unattended --replace \
    --url '$REPO_URL' --token '$TOKEN' \
    --name '$RUNNER_NAME' --labels '$LABELS' --work _work
"

cd "$DIR"
./bin/installdependencies.sh >/dev/null 2>&1 || true
./svc.sh install "$RUNNER_USER"
./svc.sh start
./svc.sh status | head -n 5
