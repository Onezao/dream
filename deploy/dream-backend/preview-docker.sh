#!/bin/bash
# (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
# Local Docker Production Image Builder & Exporter for Dream Backend (linux/amd64)

set -e

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(cd "$SCRIPT_DIR/../.." && pwd)
cd "$ROOT_DIR"

IMAGE_TAG="${IMAGE_TAG:-dream-backend:latest}"
IMAGE_FILE="${IMAGE_FILE:-dream-backend-image-$(date +%Y%m%d).tar.gz}"
STAGING_DIR="tmp/docker_backend_staging"
INSTALL_DIR="tmp/docker_backend_install"

echo "🚀 Starting Dream Backend production Docker build & export..."

if ! docker info >/dev/null 2>&1; then
  echo "❌ Docker daemon is not running or not accessible."
  exit 1
fi

# ---------------------------------------------------------------------------
# 1. Build @topeetop/dream-core & obfuscated dream-backend bundle
# ---------------------------------------------------------------------------
echo "🛠 Building @topeetop/dream-core..."
npm run build --workspace=@topeetop/dream-core

echo "🛠 Building & obfuscating @topeetop/dream-backend..."
npm run build --workspace=@topeetop/dream-backend

# ---------------------------------------------------------------------------
# 2. Prepare clean staging + standalone production dependency directory
# ---------------------------------------------------------------------------
echo "📂 Preparing staging directories..."
rm -rf "$STAGING_DIR" "$INSTALL_DIR"
mkdir -p "$STAGING_DIR" "$INSTALL_DIR"

cp dream-backend/package.json "$INSTALL_DIR/package.json"
if [ -f ".npmrc" ]; then
  cp .npmrc "$INSTALL_DIR/.npmrc"
elif [ -f "dream-backend/.npmrc" ]; then
  cp dream-backend/.npmrc "$INSTALL_DIR/.npmrc"
fi

# ---------------------------------------------------------------------------
# 3. Standalone production install (pulls @topeetop/* from GAR)
# ---------------------------------------------------------------------------
echo "⏳ Installing standalone production dependencies..."
cd "$INSTALL_DIR"
if ! npm install --omit=dev --prefer-offline --no-audit --no-package-lock --no-workspaces; then
  echo "❌ Standalone npm install failed."
  echo "   If this is a 401/403 from Google Artifact Registry, refresh credentials first:"
  echo "   npx google-artifactregistry-auth"
  exit 1
fi
rm -f .npmrc
cd "$ROOT_DIR"

# ---------------------------------------------------------------------------
# 4. Replace the published dream-core with the freshly built local package
#    (dream-backend externalizes @topeetop/dream-core; this keeps the image
#    in sync with the working tree instead of the last published version)
# ---------------------------------------------------------------------------
echo "🔗 Overriding @topeetop/dream-core with the local build..."
rm -rf "$INSTALL_DIR/node_modules/@topeetop/dream-core"
mkdir -p "$INSTALL_DIR/node_modules/@topeetop/dream-core"
cp -RL dream-core/package.json dream-core/dist "$INSTALL_DIR/node_modules/@topeetop/dream-core/"

# ---------------------------------------------------------------------------
# 5. Assemble the Docker build context (Zero-Install pattern)
# ---------------------------------------------------------------------------
echo "📦 Assembling Docker build context..."
mkdir -p "$STAGING_DIR/dist"
cp -RL dream-backend/dist/. "$STAGING_DIR/dist/"
cp dream-backend/package.json "$STAGING_DIR/package.json"
cp -RL "$INSTALL_DIR/node_modules" "$STAGING_DIR/node_modules"
cp "$SCRIPT_DIR/Dockerfile" "$STAGING_DIR/Dockerfile"
cp "$SCRIPT_DIR/.dockerignore" "$STAGING_DIR/.dockerignore"

# ---------------------------------------------------------------------------
# 6. Build image for linux/amd64
# ---------------------------------------------------------------------------
echo "🐳 Building Docker image ($IMAGE_TAG, linux/amd64)..."
docker build --platform linux/amd64 -t "$IMAGE_TAG" -f "$STAGING_DIR/Dockerfile" "$STAGING_DIR"

# ---------------------------------------------------------------------------
# 7. Export image to a gzipped tar file
# ---------------------------------------------------------------------------
echo "📦 Exporting Docker image to $IMAGE_FILE..."
docker save "$IMAGE_TAG" | gzip > "$IMAGE_FILE"

rm -rf "$STAGING_DIR" "$INSTALL_DIR"

echo "✅ Docker image '$IMAGE_TAG' built and exported successfully."
echo "✅ Exported file: $IMAGE_FILE ($(du -h "$IMAGE_FILE" | cut -f1))"
echo "-------------------------------------------------------"
echo "To deploy this on your server:"
echo "1. Upload $IMAGE_FILE to your server."
echo "2. Run: docker load < $IMAGE_FILE"
echo "3. Start the container:"
echo "   docker run -d --name dream-backend -p 8070:8070 \\"
echo "     --env-file .env.prod \\"
echo "     $IMAGE_TAG"
echo ""
echo "Notes:"
echo "- The image listens on 0.0.0.0:8070 (override with -e PORT=...)."
echo "- Production env requires SECRET_MASTER_KEY and *_CIPHER secrets."
echo "- Health check: curl http://127.0.0.1:8070/health"
echo "-------------------------------------------------------"
