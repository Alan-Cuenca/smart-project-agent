# syntax=docker/dockerfile:1
FROM node:24-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./

FROM base AS interfaz
RUN npm ci --no-audit --no-fund
COPY web ./web
# La web usa el mismo cálculo de fechas que el servidor.
COPY src/core ./src/core
RUN npm run build

FROM base
ENV NODE_ENV=production HOST=0.0.0.0
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY src ./src
COPY usuario.js auditar.js tareas.js ./
COPY --from=interfaz /app/web/dist ./web/dist
USER node
EXPOSE 3000
# Sin npm de por medio, para que el servidor reciba la señal de parada.
CMD ["node", "src/app.js"]
