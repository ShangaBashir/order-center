# Order Center API (Express + TypeScript)
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
# Install Chromium + HarfBuzz + Noto Arabic fonts for vector Kurdish/Arabic PDF rendering
RUN apk add --no-cache chromium nss freetype harfbuzz ca-certificates ttf-freefont font-noto-arabic
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser
COPY package.json package-lock.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY --from=build /app/dist ./dist
COPY assets ./assets
EXPOSE 5000
CMD ["node", "dist/index.js"]
