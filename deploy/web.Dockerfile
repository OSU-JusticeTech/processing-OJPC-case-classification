# The UI, plus the proxy that joins the two APIs into one origin.
# Build context is the repository root: see deploy/docker-compose.yml.

FROM node:24-alpine AS build

WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./

# VITE_API_URL and VITE_PROCESSING_API_URL are deliberately left unset, so the
# bundle uses relative /api/... paths and resolves through the proxy below.
# They are baked in at build time; setting them here would pin the bundle to
# one hostname.
RUN npm run build

FROM caddy:2-alpine

COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/dist /srv
