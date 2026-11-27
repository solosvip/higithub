ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE}

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY packages ./packages
COPY scripts ./scripts

ENV DATABASE_PATH=/data/hotgithub.sqlite
ENV HOST=0.0.0.0
ENV PORT=3000

EXPOSE 3000

CMD ["node", "packages/web/index.ts"]
