# One image for the web app, the worker and the migration step. Only the command differs.
FROM node:22-alpine AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

# Development: no build step. docker-compose.dev.yml mounts the code and picks the watch commands.
FROM deps AS dev
COPY . .

# The default, used by plain `docker compose up`.
FROM deps AS production
COPY . .
RUN npm run build

ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["npm", "start"]
