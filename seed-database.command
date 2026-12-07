#!/bin/bash
# Double-click to seed MongoDB and show what was stored.
cd "$(dirname "$0")" || exit 1
echo "node $(node -v 2>&1)"
npm run db:seed && npm run db:show
echo
echo "Done. You can close this window."
