FROM node:22-alpine AS builder
WORKDIR /app

COPY prisma ./prisma
COPY server/package*.json ./server/
WORKDIR /app/server
RUN npm ci

COPY server/ ./
RUN npx prisma generate --schema=../prisma/schema.prisma
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app/server
ENV NODE_ENV=production

COPY server/package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/prisma ../prisma
COPY --from=builder /app/server/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/server/dist ./dist

EXPOSE 4000 4001
USER node
CMD ["node", "dist/index.js"]
