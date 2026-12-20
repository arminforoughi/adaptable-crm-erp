FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --chown=node:node . .
USER node
ENV HOST=0.0.0.0 PORT=3000 CLOUD_CONTAINER=1
EXPOSE 3000
CMD ["node","server/main.ts"]
