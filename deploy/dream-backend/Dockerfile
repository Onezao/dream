# Dream Backend: Zero-Install Production Dockerfile
# Optimized for Cloud Run / SCF / Local Container Verification
# Image artifacts (dist/app.js, node_modules, package.json) are pre-assembled outside Docker
FROM node:20-alpine AS runner

WORKDIR /app

# Copy pre-assembled production artifacts
COPY dist/app.js ./dist/
COPY node_modules ./node_modules
COPY package.json ./

# Runtime configuration (SCF Web Function overrides PORT=9000 via scf_bootstrap)
ENV NODE_ENV=production
ENV PORT=8070
ENV HOST=0.0.0.0

EXPOSE 8070

# Start the obfuscated CJS bundle
CMD ["node", "dist/app.js"]
