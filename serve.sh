#!/usr/bin/env bash
# Build offbook and serve it locally.
#
#   ./serve.sh              install deps if needed, build, serve on http://localhost:8000
#                           and open it in the browser
#   ./serve.sh 8080         same, on port 8080 (or: PORT=8080 ./serve.sh)
#   ./serve.sh --check      also run npm test and tools/e2e.py before serving
#                           (e2e needs: pip install playwright && playwright install chromium,
#                            or CHROME=/path/to/chrome ./serve.sh --check)
#   ./serve.sh --no-open    don't open the browser
#
# Stop the server with Ctrl-C.
set -euo pipefail
cd "$(dirname "$0")"

check=0
open_browser=1
port="${PORT:-8000}"
for arg in "$@"; do
  case "$arg" in
    --check|-c) check=1 ;;
    --no-open) open_browser=0 ;;
    -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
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
url="http://localhost:$port/"
if [ "$open_browser" = 1 ]; then
  if command -v xdg-open >/dev/null; then opener=xdg-open
  elif command -v open >/dev/null; then opener=open
  else opener=""; fi
  if [ -n "$opener" ]; then
    # wait (up to ~5 s) until the server answers, then open the page
    ( for _ in $(seq 50); do
        if python3 -c "import urllib.request,sys; urllib.request.urlopen(sys.argv[1], timeout=1)" "$url" 2>/dev/null; then
          "$opener" "$url" >/dev/null 2>&1; break
        fi
        sleep 0.1
      done ) &
  fi
fi

exec python3 -m http.server "$port" --bind 127.0.0.1 -d dist
