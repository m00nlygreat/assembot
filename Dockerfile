FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends fonts-noto-cjk fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV DATABASE_PATH=/app/data/assembot.sqlite
ENV HTTP_PORT=3000

EXPOSE 3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY test ./test

RUN mkdir -p /app/data && chown -R node:node /app

USER node

CMD ["npm", "run", "start:container"]
