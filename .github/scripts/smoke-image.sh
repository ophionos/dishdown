#!/usr/bin/env bash
# Smoke test of one platform of the Dishdown image (DESIGN.md §11 step 8).
# Usage: smoke-image.sh <image> <platform>, for example dishdown:smoke linux/arm64.
#
# Checks: the server starts as uid 1000 and answers /health; the log has no
# ExperimentalWarning (the node:sqlite recheck); it creates dishdown.db in /data;
# the image's HEALTHCHECK command passes; and docker stop ends it with exit code 0
# while an SSE stream is open (SHUTDOWN_TIMEOUT and the clean SQLite close).
set -euo pipefail

image="$1"
platform="$2"
name="dishdown-smoke-${platform//\//-}"
port=3999

fail() {
	echo "FAIL ($platform): $*"
	docker logs "$name" || true
	docker rm -f "$name" > /dev/null 2>&1 || true
	exit 1
}

echo "== $platform: node, SQLite and time zone data"
docker run --rm --platform "$platform" -e TZ=Europe/Lisbon "$image" node -e "
	const { DatabaseSync } = require('node:sqlite');
	const v = new DatabaseSync(':memory:').prepare('select sqlite_version() as v').get().v;
	const tz = new Intl.DateTimeFormat('en', { timeZoneName: 'short' }).format(new Date('2026-07-01T12:00:00Z'));
	console.log('node', process.version, process.arch, '| sqlite', v, '| uid', process.getuid(), '| Lisbon in July:', tz);
	if (process.getuid() !== 1000) process.exit(2);
	if (!tz.includes('GMT+1')) process.exit(3);
"

echo "== $platform: start"
docker run -d --name "$name" --platform "$platform" -p "$port:3000" -e DISHDOWN_LOCALE=pt-PT "$image" > /dev/null

body=""
for _ in $(seq 1 60); do
	if body=$(curl -sf "http://localhost:$port/health"); then break; fi
	sleep 1
done
[ -n "$body" ] || fail "/health did not answer within 60 s"
echo "$body"
echo "$body" | grep -q '"status":"ok"' || fail "/health did not report status ok"

docker exec "$name" test -f /data/dishdown.db || fail "no /data/dishdown.db"
docker exec "$name" node -e "fetch('http://127.0.0.1:3000/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
	|| fail "the HEALTHCHECK command failed"
if docker logs "$name" 2>&1 | grep -q ExperimentalWarning; then fail "ExperimentalWarning in the log"; fi

echo "== $platform: stop with an open SSE stream"
curl -sN "http://localhost:$port/api/list/events" > /dev/null &
sse=$!
sleep 1
start=$(date +%s)
docker stop "$name" > /dev/null
took=$(( $(date +%s) - start ))
kill "$sse" 2> /dev/null || true
code=$(docker inspect -f '{{.State.ExitCode}}' "$name")
echo "stopped in ${took} s, exit code $code"
[ "$code" = "0" ] || fail "exit code $code after docker stop (137 means SIGKILL)"

docker logs "$name"
docker rm "$name" > /dev/null
echo "PASS ($platform)"
