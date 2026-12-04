#!/usr/bin/env bash
# Registers this runner with the kage repository the first time (RUNNER_TOKEN, from .env), keeps
# the registration in /runner-state (a volume), and runs it. Later starts need no token.
set -euo pipefail

cd /actions-runner
STATE=/runner-state
FILES=(.runner .credentials .credentials_rsaparams)

for f in "${FILES[@]}"; do
  if [ -f "$STATE/$f" ]; then cp "$STATE/$f" "./$f"; fi
done

if [ ! -f .runner ]; then
  if [ -z "${RUNNER_TOKEN:-}" ]; then
    echo "Not registered yet and RUNNER_TOKEN is empty: put a registration token in .env (README.md)." >&2
    exit 1
  fi
  ./config.sh --unattended --replace \
    --url "${RUNNER_URL:?}" --token "$RUNNER_TOKEN" \
    --name "${RUNNER_NAME:-$(hostname)}" --labels "${RUNNER_LABELS:?}" \
    --work /work
  for f in "${FILES[@]}"; do cp "./$f" "$STATE/$f"; done
  echo "Registered ${RUNNER_NAME:-$(hostname)} with ${RUNNER_URL}"
fi

exec ./run.sh
