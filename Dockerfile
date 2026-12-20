# Stage 1: Build the React frontend (Vite -> /app/client/dist)
FROM node:22-alpine AS client-build
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Stage 2: Production Node server (API + WebSocket + uploads + built React SPA)
FROM node:22-alpine
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/ ./
COPY --from=client-build /app/client/dist /app/client/dist
RUN mkdir -p /app/server/uploads

ENV NODE_ENV=production
EXPOSE 4000
CMD ["node", "src/server.js"]
