# Web image: the built Vue app served by nginx, which also forwards /api to the API. Build from the REPO ROOT:
#   docker build -f docker/web.Dockerfile -t sbirka-web .
FROM node:24 AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

# Manifests only, so the install layer stays cached until dependencies change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter "@matematika/web..."

COPY apps/web apps/web
# The API is on the same address as the page, so the same image works on any domain.
ENV VITE_API_URL=/api/v1
# build-only: the web's type-check fails today, see README (Kontroly a testy).
RUN pnpm --filter @matematika/web build-only

FROM nginx:stable-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
