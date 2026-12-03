
FROM node:20-slim

WORKDIR /app

ENV NODE_ENV=production

COPY text-worker/package*.json ./

RUN npm install --omit=dev

COPY text-worker/server.js ./

EXPOSE 10000

CMD ["npm", "start"]
