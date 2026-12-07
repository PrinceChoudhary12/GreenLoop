# syntax=docker/dockerfile:1

# Stage 1: Build React SPA
FROM node:24-alpine AS builder

WORKDIR /app

# Install dependencies first for Docker layer caching
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/index.html frontend/tsconfig*.json frontend/vite.config.ts ./
COPY frontend/public/ ./public/
COPY frontend/src/ ./src/

# Build optimized production bundle
ARG VITE_API_BASE_URL=""
RUN VITE_API_BASE_URL="$VITE_API_BASE_URL" npm run build

# Stage 2: Serve SPA with Nginx
FROM nginx:alpine-slim AS runner

RUN apk upgrade --no-cache busybox busybox-binsh ssl_client libcrypto3 libssl3 zlib

# Copy compiled static assets from builder stage
COPY --from=builder /app/dist /usr/share/nginx/html

# Copy production Nginx reverse proxy configuration
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY frontend/nginx-runtime.conf /etc/nginx/nginx.conf

USER nginx

# Healthcheck probe for Nginx web server
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
    CMD ["wget", "--no-verbose", "--tries=1", "--spider", "http://127.0.0.1:8080/"]

EXPOSE 8080

ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
