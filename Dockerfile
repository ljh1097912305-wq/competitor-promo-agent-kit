FROM mcr.microsoft.com/playwright:v1.61.1-noble

WORKDIR /app

COPY package.json pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --prod

COPY . .

ENV HOST=0.0.0.0
ENV PORT=3000
ENV DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 3000

CMD ["node", "./src/cli.mjs", "serve"]
