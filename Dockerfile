FROM node:24-bookworm-slim
WORKDIR /app
COPY . .
RUN npm ci && npm run build && npm prune --omit=dev && npm cache clean --force
ENV NODE_ENV=production HOST=0.0.0.0
USER node
EXPOSE 5000
CMD ["node", "server/src/server.js"]
