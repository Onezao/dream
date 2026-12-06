#!/bin/bash
# (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.

set -e

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(cd "$SCRIPT_DIR/../.." && pwd)
cd "$ROOT_DIR"

echo "🚀 Starting Dream Engineering Convention Audit..."

# 1. Scan for raw SQL keywords outside Mapper / db directories (ignoring comments)
SQL_FILES=$(find dream-core/src dream-backend/src dream-worker/src -type f -name "*.ts" \
  -not -path "*/db/*" \
  -not -path "*/dist/*" \
  -not -path "*/config/*" \
  -not -path "*/templates/*" 2>/dev/null || true)

SQL_LEAK=""
if [ -n "$SQL_FILES" ]; then
  SQL_LEAK=$(echo "$SQL_FILES" | xargs grep -nHE "SELECT\s+.*\s+FROM|INSERT\s+INTO|UPDATE\s+.*\s+SET|DELETE\s+FROM" 2>/dev/null \
    | grep -vE "^[^:]+:[0-9]+:\s*(//|\*|/\*)" || true)
fi
if [ -n "$SQL_LEAK" ]; then
  echo "❌ Error: SQL detected outside of Mapper / db files:"
  echo "$SQL_LEAK"
  exit 1
fi

# 2. Scan for direct process.env access outside config/plugins/app.ts (ignoring NODE_ENV checks)
ENV_LEAK_CORE=$(grep -rn "process\.env" dream-core/src/ --exclude-dir=dist 2>/dev/null || true)
ENV_LEAK_WORKER=$(grep -rn "process\.env" dream-worker/src/ --exclude-dir=config --exclude-dir=dist 2>/dev/null || true)
ENV_LEAK_BACKEND=$(grep -rn "process\.env" dream-backend/src/ \
  --exclude-dir=config --exclude-dir=plugins --exclude-dir=dist --exclude="app.ts" 2>/dev/null \
  | grep -v "process\.env\.NODE_ENV" || true)

ENV_LEAK="${ENV_LEAK_CORE}${ENV_LEAK_WORKER}${ENV_LEAK_BACKEND}"
if [ -n "$ENV_LEAK" ]; then
  echo "❌ Error: Direct process.env access detected outside of config:"
  echo "$ENV_LEAK_CORE"
  echo "$ENV_LEAK_WORKER"
  echo "$ENV_LEAK_BACKEND"
  exit 1
fi

# 3. Verify standard Topee copyright header in all .ts and .vue source files
SRC_FILES=$(find dream-core/src dream-backend/src dream-worker/src dream-frontend/src \
  -type f \( -name "*.ts" -o -name "*.vue" \) 2>/dev/null || true)
COPYRIGHT_MISSING=""
if [ -n "$SRC_FILES" ]; then
  COPYRIGHT_MISSING=$(grep -L "Topee (https://topee.top)" $SRC_FILES || true)
fi
if [ -n "$COPYRIGHT_MISSING" ]; then
  echo "❌ Error: Missing copyright headers in:"
  echo "$COPYRIGHT_MISSING"
  exit 1
fi

# 4. Verify zero self-managed pg Pool instantiation (must use @topeetop/shared-core)
POOL_LEAK=$(grep -rnE "new\s+Pool\s*\(" dream-core/src dream-backend/src dream-worker/src 2>/dev/null || true)
if [ -n "$POOL_LEAK" ]; then
  echo "❌ Error: Direct pg Pool instantiation detected (must use @topeetop/shared-core):"
  echo "$POOL_LEAK"
  exit 1
fi

# 5. Verify no relative cross-package imports (must use @topeetop/* workspace package names)
CROSS_PKG_LEAK=$(grep -rnE "\.\./\.\./dream-(core|backend|worker|frontend)" \
  dream-core/src dream-backend/src dream-worker/src dream-frontend/src 2>/dev/null || true)
if [ -n "$CROSS_PKG_LEAK" ]; then
  echo "❌ Error: Relative cross-package import detected (use @topeetop/* instead):"
  echo "$CROSS_PKG_LEAK"
  exit 1
fi

# 6. Verify @topeetop/dream-core version bump & downstream sync when core changed
if [ -f "scripts/sync-core-version.mjs" ]; then
  node scripts/sync-core-version.mjs --check
fi

echo "✅ Audit Passed. Code complies with Dream engineering standards."
