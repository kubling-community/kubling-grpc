#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
LANGUAGE="${1:-all}"
case "$LANGUAGE" in
  all|go|java|python|js) ;;
  *) echo "Usage: $0 [all|go|java|python|js]" >&2; exit 2 ;;
esac

"${SCRIPT_DIR}/tools/bootstrap.sh"

if [[ "$LANGUAGE" == all || "$LANGUAGE" == go ]]; then
  tools/bin/buf generate --template buf.gen.yaml
fi
for sdk in java python js; do
  if [[ "$LANGUAGE" == all || "$LANGUAGE" == "$sdk" ]]; then
    tools/bin/buf generate --template "sdk-$sdk/buf.gen.yaml"
  fi
done

python3 tools/generate_features.py --language "$LANGUAGE"
