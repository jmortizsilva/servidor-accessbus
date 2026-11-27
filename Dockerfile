# Compilación: instala todo, compila el TypeScript a dist/ y quita lo de desarrollo.
FROM node:24 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Ejecución: solo lo compilado y las dependencias de producción.
FROM node:24-slim AS runtime
ENV NODE_ENV=production
# Commit del que sale la imagen. Opcional: `/` dice igualmente cuándo se construyó el código.
ARG COMMIT=""
ENV COMMIT=$COMMIT
WORKDIR /app
COPY package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "dist/index.js"]
