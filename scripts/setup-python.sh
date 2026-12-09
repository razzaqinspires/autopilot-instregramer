#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

BOOTSTRAP_PYTHON="${PYTHON_BOOTSTRAP_BIN:-python3}"
if ! command -v "$BOOTSTRAP_PYTHON" >/dev/null 2>&1; then
  printf 'Python bootstrap interpreter not found: %s\n' "$BOOTSTRAP_PYTHON" >&2
  printf 'Install Python 3.11+ first (Termux: pkg install python).\n' >&2
  exit 1
fi

if [ ! -x ".venv/bin/python" ]; then
  "$BOOTSTRAP_PYTHON" -m venv .venv
fi

PYTHON="$ROOT_DIR/.venv/bin/python"
"$PYTHON" -m pip install --upgrade pip setuptools wheel
"$PYTHON" -m pip install --no-cache-dir -r requirements.txt

"$PYTHON" - <<'PY'
import sys
import instagrapi
import PIL

print("Python:", sys.executable)
print("instagrapi:", instagrapi.__version__)
print("Pillow:", PIL.__version__)
print("Python Instagram environment is ready.")
PY
