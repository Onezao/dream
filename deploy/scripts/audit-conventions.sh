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

# Helper: filter out legacy ratchet allowlist entries (DO NOT add new entries; shrink to zero over time)
filter_ratchet() {
  local input="$1"
  shift
  if [ -z "$input" ]; then
    return 0
  fi
  local line allowed is_allowed
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    is_allowed=0
    for allowed in "$@"; do
      if [ "$line" = "$allowed" ]; then
        is_allowed=1
        break
      fi
    done
    if [ "$is_allowed" -eq 0 ]; then
      echo "$line"
    fi
  done <<< "$input"
}

# 7. Forbid new test files under src/__tests__/ (tests must live under tests/)
SRC_TESTS_FOUND=$(find dream-core/src dream-backend/src dream-worker/src dream-frontend/src \
  -path "*/__tests__/*" -type f 2>/dev/null | sort || true)
SRC_TESTS_VIOLATIONS=$(filter_ratchet "$SRC_TESTS_FOUND" \
  "dream-core/src/__tests__/parentOpenClassService.test.ts")
if [ -n "$SRC_TESTS_VIOLATIONS" ]; then
  echo "❌ Error: Test files must live under tests/, not src/__tests__/ (see docs/ENGINEERING_PLAYBOOK.md §5.2):"
  echo "$SRC_TESTS_VIOLATIONS"
  exit 1
fi

# 8. Forbid new *Controller.ts files from importing/referencing *Mapper directly
CTRL_MAPPER_FOUND=$(grep -lE "Mapper\b" dream-backend/src/controllers/*Controller.ts 2>/dev/null | sort || true)
CTRL_MAPPER_VIOLATIONS=$(filter_ratchet "$CTRL_MAPPER_FOUND" \
  "dream-backend/src/controllers/AttendanceController.ts" \
  "dream-backend/src/controllers/OrdersController.ts" \
  "dream-backend/src/controllers/ReportsController.ts" \
  "dream-backend/src/controllers/SchedulingController.ts")
if [ -n "$CTRL_MAPPER_VIOLATIONS" ]; then
  echo "❌ Error: Controller must not import/inject *Mapper directly; delegate via Service/QueryService (see docs/ENGINEERING_PLAYBOOK.md §3.2):"
  echo "$CTRL_MAPPER_VIOLATIONS"
  exit 1
fi

# 9. Enforce role filename suffixes in routes/, middlewares/, adapters/, composition/, jobs/
SUFFIX_CANDIDATES=$(
  {
    find dream-backend/src/routes dream-worker/src/routes -maxdepth 1 -type f -name "*.ts" ! -name "*.routes.ts" ! -name "index.ts" 2>/dev/null || true
    find dream-backend/src/middlewares -maxdepth 1 -type f -name "*.ts" ! -name "*.middleware.ts" ! -name "index.ts" 2>/dev/null || true
    find dream-backend/src/adapters dream-worker/src/adapters -maxdepth 1 -type f -name "*.ts" ! -name "*.adapter.ts" ! -name "index.ts" 2>/dev/null || true
    find dream-backend/src/composition dream-worker/src/composition -maxdepth 1 -type f -name "*.ts" ! -name "*.composition.ts" ! -name "index.ts" 2>/dev/null || true
    find dream-worker/src/jobs -maxdepth 1 -type f -name "*.ts" ! -name "*.job.ts" ! -name "types.ts" ! -name "index.ts" 2>/dev/null || true
  } | sort
)
SUFFIX_VIOLATIONS=$(filter_ratchet "$SUFFIX_CANDIDATES" \
  "dream-backend/src/adapters/roleInvalidation.notifier.ts" \
  "dream-worker/src/jobs/weeklyTransferRemind.ts")
if [ -n "$SUFFIX_VIOLATIONS" ]; then
  echo "❌ Error: File does not match mandatory role suffix (*.routes.ts / *.middleware.ts / *.adapter.ts / *.composition.ts / *.job.ts; see docs/ENGINEERING_PLAYBOOK.md §4.1):"
  echo "$SUFFIX_VIOLATIONS"
  exit 1
fi

echo "✅ Audit Passed. Code complies with Dream engineering standards."
