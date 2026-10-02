FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/bot/package.json packages/bot/package.json
COPY packages/zte-router/package.json packages/zte-router/package.json
RUN npm ci

COPY tsconfig.base.json ./
COPY packages ./packages
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
CMD ["npm", "start"]
