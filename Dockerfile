FROM node:24-bookworm AS client-build
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app/server

COPY server/package*.json ./
RUN npm ci
COPY server/ ./
COPY data/ /app/data/
COPY --from=client-build /app/client/dist /app/client/dist

ENV NODE_ENV=production
ENV PORT=3001
ENV DATABASE_PATH=/app/data/database.sqlite

EXPOSE 3001
CMD ["npm", "run", "start"]
