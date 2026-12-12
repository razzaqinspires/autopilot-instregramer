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

PLATFORM="$("$BOOTSTRAP_PYTHON" -c 'import sys; print(sys.platform)')"
PIP_ARGS=()

if [ "$PLATFORM" = "android" ]; then
  if ! command -v pkg >/dev/null 2>&1; then
    printf 'Android Python detected, but the Termux pkg command is unavailable.\n' >&2
    exit 1
  fi
  pkg install -y python-pillow

  if [ ! -x ".venv/bin/python" ]; then
    "$BOOTSTRAP_PYTHON" -m venv --system-site-packages .venv
  elif [ -f ".venv/pyvenv.cfg" ]; then
    # Make Termux's native python-pillow visible inside an existing venv.
    sed -i 's/^include-system-site-packages = false/include-system-site-packages = true/' .venv/pyvenv.cfg
  fi

  PIP_ARGS+=(--extra-index-url "https://termux-user-repository.github.io/pypi/")
else
  if [ ! -x ".venv/bin/python" ]; then
    "$BOOTSTRAP_PYTHON" -m venv .venv
  fi
fi

PYTHON="$ROOT_DIR/.venv/bin/python"
"$PYTHON" -m pip install --upgrade pip setuptools wheel
"$PYTHON" -m pip install --no-cache-dir "${PIP_ARGS[@]}" -r requirements.txt

"$PYTHON" - <<'PY'
import sys
import instagrapi
import PIL
import yt_dlp

print("Python:", sys.executable)
print("instagrapi:", instagrapi.__version__)
print("Pillow:", PIL.__version__)
print("yt-dlp:", yt_dlp.version.__version__)
print("Python Instagram and local media environment is ready.")
PY
