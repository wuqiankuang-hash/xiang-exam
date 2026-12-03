FROM node:22-bookworm-slim
WORKDIR /app
COPY docs/ ./docs/
COPY preview/ ./preview/
RUN node --check preview/server.mjs && node --check preview/grader.mjs && node --check preview/ink.mjs
USER node
EXPOSE 8787
CMD ["node", "preview/server.mjs"]
