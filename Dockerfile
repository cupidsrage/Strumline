# Strumline web app (installable on iPhone from Safari: Share → Add to Home Screen).
# Coolify: Dockerfile build pack, port 3000.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY web/ ./
# The player page is the same file the Android app ships.
COPY app/src/main/assets/index.html ./public/index.html
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "server.js"]
