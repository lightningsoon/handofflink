ARG NODE_IMAGE=node:24-alpine
FROM ${NODE_IMAGE}
WORKDIR /app
ENV HOST=0.0.0.0 PORT=8787 DATA_DIR=/app/data
COPY assets.mjs usage.mjs agents.mjs updates.mjs mcp.mjs changes.mjs handoff.mjs link.mjs relay.mjs store.mjs server.mjs archive.mjs package.json LICENSE THIRD-PARTY-NOTICES.txt ./
COPY public/ ./public/
RUN mkdir -p /app/data && chown node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=4s --start-period=5s CMD node -e "fetch('http://127.0.0.1:8787/healthz').then(r=>process.exit(r.ok?0:1))"
CMD ["node","server.mjs"]
