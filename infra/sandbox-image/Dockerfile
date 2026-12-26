FROM node:26.15.1-bookworm-slim

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOME=/home/sandbox

RUN npm install -g pnpm@12.30.1

# Unprivileged sandbox user (uid/gid 10001)
RUN groupadd --gid 10001 sandbox \
 && useradd --uid 10001 --gid 10001 --create-home --shell /bin/sh sandbox

# Copy starter template and pre-install dependencies so sandboxes start quickly
# even when offline or behind Verdaccio cache.
WORKDIR /opt/template
COPY templates/nextjs-fullstack/ ./
COPY infra/sandbox-image/pnpm-workspace.yaml ./pnpm-workspace.yaml
RUN printf "save-exact=true\nregistry=http://verdaccio:4873/\n" > /home/sandbox/.npmrc \
 && pnpm --config.registry=https://registry.npmjs.org/ install --ignore-scripts \
 && chown -R 10001:10001 /opt/template /home/sandbox

RUN mkdir -p /workspace && chown 10001:10001 /workspace
USER 10001:10001
WORKDIR /workspace

# Entry script copies /opt/template into /workspace only on first run,
# then runs the Next.js dev server with hot reload on port 3000.
EXPOSE 3000
CMD ["sh", "-c", "if [ ! -f /workspace/package.json ]; then cp -a /opt/template/. /workspace/; fi && exec ./node_modules/.bin/next dev --turbopack -H 0.0.0.0 -p 3000"]
