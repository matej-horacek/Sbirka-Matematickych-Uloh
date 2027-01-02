# API image. Build from the REPO ROOT (the API needs the whole pnpm workspace):
#   docker build -f apps/api/Dockerfile -t sbirka-api .
# All COPY paths below are relative to that root, not to this folder.
FROM node:24

# pnpm: corepack ships with Node and installs the version from "packageManager" in package.json
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

WORKDIR /app

# 1. Manifests only, so the install layer stays cached until dependencies change.
#    .npmrc is needed: its settings are recorded in the lockfile and --frozen-lockfile checks them.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/
COPY packages/shared/contracts/package.json packages/shared/contracts/
COPY tooling/typescript/package.json tooling/typescript/
# "api..." = the API and every workspace package it depends on (contracts, tsconfig); web is skipped.
RUN pnpm install --frozen-lockfile --filter "@matematika/api..."

# 2. Sources (.dockerignore keeps out node_modules, dist, .env, storage). Only what the API needs, so a change in
#    the web or the docs doesn't rebuild it.
COPY tooling tooling
COPY packages packages
COPY apps/api apps/api

# 3. Build: Prisma client first (the API imports it), then contracts + API in dependency order.
RUN pnpm --filter @matematika/api db:generate
RUN pnpm --filter "@matematika/api..." build

# Run from the API folder, so relative paths (storage default, .env lookup) match dev.
WORKDIR /app/apps/api
EXPOSE 3000
CMD ["node", "dist/main"]
