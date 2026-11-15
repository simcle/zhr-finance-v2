FROM node:24-bookworm-slim
WORKDIR /work
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/ packages/
RUN npm ci --ignore-scripts
COPY apps/api/src/ apps/api/src/
COPY apps/api/integration-support/ apps/api/integration-support/
COPY apps/api/integration/allocation-admin-isolated.integration.mjs apps/api/integration/allocation-admin-isolated.integration.mjs
USER node
# M1–M2 has no runtime execution path; M3 must review the future entrypoint.
CMD ["node", "-e", "process.stderr.write('M033B_PER_RUN_EXECUTION_NOT_IMPLEMENTED\\n');process.exit(1)"]
