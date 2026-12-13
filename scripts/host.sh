#!/bin/bash
set -euo pipefail

START_DELAY="${HOST_START_DELAY_SEC:-12}"
if [ "$START_DELAY" -gt 0 ]; then
  echo "[friday-host] Waiting ${START_DELAY}s before connecting to respect server throttle..."
  sleep "$START_DELAY"
fi

EXTRA_ARGS=()
if [ "${INLINE_OUTPUT_SCHEMAS:-0}" = "1" ]; then
  EXTRA_ARGS+=(--inline-output-schemas)
fi
if [ "${DEBUG_EXECUTE_JAVASCRIPT:-0}" = "1" ]; then
  EXTRA_ARGS+=(--debug-execute-javascript)
fi
# The bot's own scripts shadow shared ones of the same name.
for dir in /own-scripts /shared-scripts; do
  if [ -d "$dir" ]; then EXTRA_ARGS+=(--script-dir "$dir"); fi
done
if [ -n "${SCREENSHOT_DIR:-}" ]; then
  EXTRA_ARGS+=(--screenshot-dir "$SCREENSHOT_DIR")
fi

bun src/server/host.ts \
  --listen-host 0.0.0.0 \
  --listen-port "${MCP_PORT:-25575}" \
  --minecraft-host "${MINECRAFT_HOST:?MINECRAFT_HOST is required}" \
  --minecraft-port "${MINECRAFT_PORT:-25565}" \
  --username "${BOT_USERNAME:-Friday}" \
  --version "${MINECRAFT_VERSION:-26.3}" \
  --auth "${MINECRAFT_AUTH:-offline}" \
  --instance-id "${BOT_USERNAME:-Friday}" \
  --connect-timeout-ms "${CONNECT_TIMEOUT_MS:-45000}" \
  --data-root /data \
  "${EXTRA_ARGS[@]}" &
pid=$!

trap 'kill -TERM "$pid" 2>/dev/null || :; wait "$pid" || :; exit 0' TERM INT

ever_ready=0
unhealthy_since=$SECONDS
while kill -0 "$pid" 2>/dev/null; do
  if node -e "
    fetch('http://127.0.0.1:${MCP_PORT:-25575}/health', { signal: AbortSignal.timeout(5000) })
      .then(async r => {
        const h = await r.json().catch(() => null);
        if (h?.runtime?.state === 'failed') process.exit(2);
        if (h?.runtime?.state === 'rejoining') process.exit(0);
        process.exit(r.ok && h?.minecraft?.connected === true ? 0 : 1);
      })
      .catch(() => process.exit(1));
  "; then
    ever_ready=1
    unhealthy_since=$SECONDS
  else
    rc=$?
    if [ "$rc" -eq 2 ]; then
      echo "[friday-host] Runtime failed; stopping for clean container restart." >&2
      kill -TERM "$pid" 2>/dev/null || :
      wait "$pid" || :
      exit 1
    fi
    limit=80
    if [ "$ever_ready" -eq 1 ]; then limit=35; fi
    if (( SECONDS - unhealthy_since > limit )); then
      echo "[friday-host] Unhealthy for >${limit}s; stopping for clean container restart." >&2
      kill -TERM "$pid" 2>/dev/null || :
      wait "$pid" || :
      exit 1
    fi
  fi
  sleep 5
done
wait "$pid"
