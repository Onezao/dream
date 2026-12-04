#!/bin/bash
# (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
#
# Extract a Markdown section by heading number or heading text.
# Output: matched heading + body, stopping at the next heading of the same or higher level.
#
# Usage:
#   ./scripts/doc-section.sh <file> <heading>
#   ./scripts/doc-section.sh docs/BUSINESS_RULES.md 3.2
#   ./scripts/doc-section.sh DESIGN.md "样式开发红线"
#   ./scripts/doc-section.sh DESIGN.md 8

set -euo pipefail

FILE="${1:-}"
PATTERN="${2:-}"

if [ -z "$FILE" ] || [ -z "$PATTERN" ]; then
  sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
fi

if [ ! -f "$FILE" ]; then
  echo "❌ File not found: $FILE" >&2
  exit 1
fi

if ! awk -v pattern="$PATTERN" '
  BEGIN {
    numeric = (pattern ~ /^[0-9]+(\.[0-9]+)*[a-z]?$/)
    found = 0
    start_level = 0
  }
  {
    is_heading = ($0 ~ /^#+[ \t]+/)
    level = 0
    if (is_heading) {
      match($0, /^#+/)
      level = RLENGTH
    }

    if (!found) {
      matched = 0
      if (is_heading) {
        if (numeric) {
          heading = $0
          sub(/^#+[ \t]+/, "", heading)
          if (match(heading, /^[0-9]+(\.[0-9]+)*[a-z]?/)) {
            token = substr(heading, RSTART, RLENGTH)
            if (token == pattern) matched = 1
          }
        } else if (index(tolower($0), tolower(pattern)) > 0) {
          matched = 1
        }
      }
      if (matched) {
        found = 1
        start_level = level
        print
      }
      next
    }

    if (is_heading && level <= start_level) {
      exit 0
    }
    print
  }
  END {
    if (!found) exit 2
  }
' "$FILE"; then
  echo "❌ Section not found: '$PATTERN' in $FILE" >&2
  exit 1
fi
