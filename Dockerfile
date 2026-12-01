FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 DATA_DIR=/app/data
COPY --chown=node:node package.json local-server.mjs ./
COPY --chown=node:node src/routing.ts src/types.ts src/map-ui.ts src/map-ui.css ./src/
COPY --chown=node:node local ./local/
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 8787
CMD ["node", "local-server.mjs"]
