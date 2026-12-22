# Keep the Node patch in sync with .node-version, .nvmrc and package.json.
FROM node:24.22.1-alpine3.24 AS build
WORKDIR /app
ENV HUSKY=0
COPY .node-version .nvmrc ./
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json vite.config.js ./
COPY apps ./apps
COPY packages ./packages
COPY public ./public
COPY scripts ./scripts
RUN npm install --prefix /build-tools "$(node -p 'require("./package.json").packageManager')" \
    && /build-tools/node_modules/.bin/pnpm install --frozen-lockfile \
    && /build-tools/node_modules/.bin/pnpm build

FROM nginx:1.30.6-alpine3.24 AS static
COPY deployment/nginx/static.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /opt/word-gpt/taskpane
COPY LICENSE /opt/word-gpt/LICENSE
