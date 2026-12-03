
FROM node:20-bookworm-slim

ENV NODE_ENV=production
ENV TMP_DIR=/tmp/flow-render

WORKDIR /app

# Install FFmpeg and certificate support.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ffmpeg \
       ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install Node.js dependencies.
COPY package*.json ./

RUN npm install --omit=dev --no-audit --no-fund

# Copy the worker source.
COPY --chown=node:node . .

# Prepare temporary rendering directory.
RUN mkdir -p /tmp/flow-render \
    && chown -R node:node /app /tmp/flow-render

# Run without root privileges.
USER node

EXPOSE 10000

CMD ["npm", "start"]
