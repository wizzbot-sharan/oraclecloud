# Status: DRAFT
FROM mcr.microsoft.com/playwright:v1.64.1-noble

WORKDIR /app

COPY package.json pnpm-lock.yaml ./
RUN npm install -g pnpm@12.21.0 && pnpm install --frozen-lockfile --ignore-scripts

COPY . .

ENV NODE_ENV=production
CMD ["node", "scripts/serve-viewer.mjs"]
