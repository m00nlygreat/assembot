FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends fontconfig fonts-noto-cjk fonts-noto-color-emoji \
  && fc-cache -f \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV DATABASE_PATH=/app/data/assembot.sqlite
ENV HTTP_PORT=3000
ENV ASSEMBOT_FONT_PATH=/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc
ENV ASSEMBOT_BOLD_FONT_PATH=/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc

EXPOSE 3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY test ./test

RUN mkdir -p /app/data && chown -R node:node /app

USER node

CMD ["npm", "run", "start:container"]
