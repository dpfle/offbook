#!/usr/bin/env bash
# Build offbook and serve it locally.
#
#   ./serve.sh              install deps if needed, build, serve on http://localhost:8000
#   ./serve.sh 8080         same, on port 8080 (or: PORT=8080 ./serve.sh)
#   ./serve.sh --check      also run npm test and tools/e2e.py before serving
#                           (e2e needs: pip install playwright && playwright install chromium,
#                            or CHROME=/path/to/chrome ./serve.sh --check)
#
# Stop the server with Ctrl-C.
set -euo pipefail
cd "$(dirname "$0")"

check=0
port="${PORT:-8000}"
for arg in "$@"; do
  case "$arg" in
    --check|-c) check=1 ;;
    -h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *[!0-9]*|'') echo "unknown argument: $arg (try --help)" >&2; exit 2 ;;
    *) port="$arg" ;;
  esac
done

# npm ci only when node_modules is missing or older than package-lock.json
if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "==> npm ci"
  npm ci
fi

echo "==> python3 tools/build.py"
python3 tools/build.py

if [ "$check" = 1 ]; then
  echo "==> npm test"
  npm test
  if ! python3 -c "import playwright" 2>/dev/null; then
    echo "e2e needs Python playwright: pip install playwright && playwright install chromium" >&2
    exit 1
  fi
  echo "==> python3 tools/e2e.py"
  python3 tools/e2e.py ${CHROME:+--chrome "$CHROME"}
fi

echo
echo "==> offbook at http://localhost:$port/   (Ctrl-C to stop)"
echo
exec python3 -m http.server "$port" --bind 127.0.0.1 -d dist
