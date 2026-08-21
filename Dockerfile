FROM node:22-alpine

WORKDIR /app
COPY backend/package*.json ./backend/
RUN apk add --no-cache python3 make g++ \
  && cd backend \
  && npm ci --omit=dev

COPY backend ./backend
COPY frontend ./frontend
RUN mkdir -p /var/data

ENV NODE_ENV=production
ENV PORT=3000
ENV DATABASE_FILE=/var/data/ideas.db
EXPOSE 3000
CMD ["node", "backend/server.js"]
