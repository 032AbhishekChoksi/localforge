FROM node:26.15.1-bookworm-slim

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV HOME=/home/app

# Fixed unprivileged runtime user (uid/gid 10001) matching release volume ownership.
# Generated Dockerfiles are NEVER built on the host; published apps copy Next.js
# standalone build output into a volume mounted at /app inside this fixed image.
RUN groupadd --gid 10001 app \
 && useradd --uid 10001 --gid 10001 --create-home --shell /usr/sbin/nologin app \
 && mkdir -p /app \
 && chown 10001:10001 /app /home/app

WORKDIR /app
USER 10001:10001
EXPOSE 3000
CMD ["node", "server.js"]
