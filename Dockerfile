# Bug Replay: web app (Vite preview) + LLM proxy in one container.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build
ENV API_PORT=8787
EXPOSE 5173
CMD ["npx", "concurrently", "-k", "npm run start -w @bugreplay/server", "npm run preview -w @bugreplay/web -- --host 0.0.0.0"]
