# Status: DRAFT
FROM mcr.microsoft.com/playwright:v1.64.1-noble

WORKDIR /app

COPY package.json pnpm-lock.yaml ./
RUN corepack enable && corepack pnpm install --frozen-lockfile

COPY . .

ENV NODE_ENV=production
CMD ["node", "scripts/serve-viewer.mjs"]
