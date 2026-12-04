# The SPA as a container image (K1): built once, configured at start-up through API_URL.
# Cloudflare Pages keeps building from source (npm run build) and never uses this file.
# Built from the repo root (docker build -f frontend/Dockerfile .): the "How it's tested" page
# bundles ../evals/results.json at build time (#74). Frontend/Dockerfile.dockerignore keeps the
# context to the frontend and that one file.

FROM node:22.23.5-trixie-slim AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY evals/results.json /evals/results.json
# No VITE_API_URL here: the container's /config.js sets the API URL at runtime.
RUN npm run build

# Non-root (uid 101), listens on 8080; pid and temp files already under /tmp.
FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24
COPY frontend/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=0755 frontend/docker/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
