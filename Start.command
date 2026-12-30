#!/bin/bash
# Local developer launcher for the packaged project.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ ! -x .venv/bin/python ]]; then
  python_bin=""
  for candidate in python3.14 python3.13 python3.12 "$HOME/.local/share/uv/python/cpython-3.14-macos-aarch64-none/bin/python3" python3; do
    if command -v "$candidate" >/dev/null && "$candidate" -c 'import sys;sys.exit(sys.version_info < (3,12))'; then
      python_bin="$candidate"
      break
    fi
  done
  if [[ -z "$python_bin" ]]; then
    echo 'Install Python 3.12 or newer, then try again.'
    exit 1
  fi
  "$python_bin" -m venv .venv
fi
if [[ -d wheels ]]; then
  .venv/bin/python -m pip install --no-index --find-links wheels -r requirements.txt
else
  .venv/bin/python -m pip install -r requirements.txt
fi
if [[ ! -s ui/dist/index.html ]]; then
  (cd ui && npm ci && npm run build)
fi
.venv/bin/python server/manage.py check
if [[ "${1:-}" == "--check" ]]; then
  source .venv/bin/activate
  (cd server && python manage.py test)
  exit
fi
echo 'Wayline will open in your browser. Leave this window open. Press Control+C to stop.'
if [[ "$(uname)" == Darwin ]]; then
  (for _ in {1..20}; do
     if curl --silent --fail --max-time 1 http://127.0.0.1:8787/health/ | grep -q '"status": "ok"'; then
       open http://127.0.0.1:8787/
       break
     fi
     sleep 1
   done) &
fi
exec .venv/bin/python server/manage.py runserver 127.0.0.1:8787 --noreload
