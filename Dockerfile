FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY src ./src
CMD ["node", "src/main.ts"]
