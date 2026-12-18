FROM node:24-alpine
WORKDIR /app
COPY crypto.ts google.ts server.ts ./
USER node
EXPOSE 3002
CMD ["node", "server.ts"]
