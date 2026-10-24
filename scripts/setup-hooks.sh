#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

chmod +x .githooks/pre-commit .githooks/pre-push
git config core.hooksPath .githooks

printf 'Git hooks enabled: core.hooksPath=%s\n' "$(git config --get core.hooksPath)"
printf '  pre-commit: smoke test:ui khi staged files chạm UI/test\n'
printf '  pre-push:   audit:ui khi có thay đổi UI/test so với upstream\n'
