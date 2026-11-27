# syntax=docker/dockerfile:1
#
# Dishdown image (DESIGN.md §10). Two stages:
#
# - build: runs on the build machine's own platform ($BUILDPLATFORM). The output is
#   plain JavaScript with no native modules, so one build serves amd64 and arm64.
# - runtime: node:26-slim with only apps/web/build. It has no RUN step, so a
#   multi-platform build needs no emulation.
#
# Keep the Node major in step with .nvmrc and package.json "engines".

ARG NODE_VERSION=26

FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-slim AS build
WORKDIR /src
# The manifests first, so `npm ci` stays cached while only the source changes.
COPY package.json package-lock.json .npmrc .nvmrc ./
COPY packages/core/package.json packages/core/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY packages/ packages/
COPY apps/ apps/
# adapter-node writes ES modules: the small package.json marks the folder as such
# without the app's own package.json. /out/data becomes the empty, node-owned /data
# of the runtime stage, which cannot RUN mkdir or chown.
RUN npm run build \
	&& printf '{ "type": "module", "private": true }\n' > apps/web/build/package.json \
	&& mkdir -p /out/data

FROM node:${NODE_VERSION}-slim
LABEL org.opencontainers.image.title="Dishdown" \
	org.opencontainers.image.description="Self-hosted Markdown recipes, dated meal plans and a multi-language shopping list" \
	org.opencontainers.image.source="https://github.com/ophionos/dishdown" \
	org.opencontainers.image.licenses="AGPL-3.0-only"
# SHUTDOWN_TIMEOUT: docker stop sends SIGKILL after 10 s. Open SSE streams keep the
# server from closing, so adapter-node ends them after 5 s and then closes SQLite
# (sveltekit:shutdown).
ENV NODE_ENV=production \
	PORT=3000 \
	DISHDOWN_DATA_DIR=/data \
	SHUTDOWN_TIMEOUT=5
WORKDIR /app
COPY --from=build /src/apps/web/build ./build
COPY --from=build /src/apps/web/scripts/hash-password.mjs ./hash-password.mjs
COPY LICENSE THIRD_PARTY_NOTICES ./
COPY --from=build --chown=node:node /out/data /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
	CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "build"]
