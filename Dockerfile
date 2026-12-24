FROM node:22-bookworm-slim
ARG APP_DIR
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node ${APP_DIR}/package.json ${APP_DIR}/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY --chown=node:node ${APP_DIR}/ ./
CMD ["npm", "run", "dev"]
