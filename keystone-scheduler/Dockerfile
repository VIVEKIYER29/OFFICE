FROM node:22-slim AS build
WORKDIR /app
COPY . .
RUN npm ci || npm install
RUN npm test && npm run build

FROM node:22-slim
WORKDIR /app
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/packages ./packages
COPY --from=build /app/server/package.json ./server/package.json
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/web/package.json ./web/package.json
COPY --from=build /app/web/dist ./web/dist
RUN npm install --omit=dev -w server
ENV PORT=4000 DB_FILE=/app/server/data/keystone.db
EXPOSE 4000
WORKDIR /app/server
CMD ["node", "dist/index.js"]
