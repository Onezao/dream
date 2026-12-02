#!/bin/bash
# (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
# Local Simulation for Tencent SCF Packaging (Dream Backend)

set -e

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(cd "$SCRIPT_DIR/../.." && pwd)
cd "$ROOT_DIR"

echo "🚀 Starting local SCF build simulation for dream-backend..."

# 1. Build @topeetop/dream-core & obfuscated dream-backend bundle
echo "🛠 Building @topeetop/dream-core..."
npm run build --workspace=@topeetop/dream-core

echo "🛠 Building & obfuscating @topeetop/dream-backend..."
npm run build --workspace=@topeetop/dream-backend

# 2. Prepare clean SCF staging directory
DEPLOY_DIR="tmp/scf_deploy_backend"
STAGE_PKG_DIR="tmp/scf_install_backend"
rm -rf "$DEPLOY_DIR" "$STAGE_PKG_DIR"
mkdir -p "$DEPLOY_DIR/dist" "$STAGE_PKG_DIR"

cp dream-backend/dist/app.js "$DEPLOY_DIR/dist/"
cp dream-backend/package.json "$DEPLOY_DIR/"
cp "$SCRIPT_DIR/scf_bootstrap" "$DEPLOY_DIR/"
chmod +x "$DEPLOY_DIR/scf_bootstrap"

# 3. Install standalone production dependencies (mirrors Cloud Build --no-workspaces)
echo "⏳ Installing standalone production dependencies..."
cp dream-backend/package.json "$STAGE_PKG_DIR/"
if [ -f ".npmrc" ]; then
  cp .npmrc "$STAGE_PKG_DIR/"
elif [ -f "dream-backend/.npmrc" ]; then
  cp dream-backend/.npmrc "$STAGE_PKG_DIR/"
fi

cd "$STAGE_PKG_DIR"
npm install --omit=dev --prefer-offline --no-audit --no-package-lock --no-workspaces
cp -RL node_modules "$ROOT_DIR/$DEPLOY_DIR/"
cd "$ROOT_DIR"

# 4. Package zip artifact
ZIP_PATH="tmp/dream-backend-scf-preview.zip"
rm -f "$ZIP_PATH"
cd "$DEPLOY_DIR"
zip -q -r "$ROOT_DIR/$ZIP_PATH" .
cd "$ROOT_DIR"

rm -rf "$STAGE_PKG_DIR"

echo "✅ Success! Preview SCF zip created at: $ZIP_PATH"
echo "   Contents: [dist/app.js, node_modules/, package.json, scf_bootstrap]"
