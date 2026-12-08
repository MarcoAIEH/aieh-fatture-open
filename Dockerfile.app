# App completa (dati reali) per un server proprio, es. Coolify. Basic Auth obbligatorio, sempre dietro HTTPS.
# Variabili da impostare: FATTURE_USER, FATTURE_PASSWORD, FATTURE_ALLOWED_HOSTS (il nome di dominio). Volume persistente su /data.
FROM node:22-alpine
WORKDIR /app
COPY . .
RUN mkdir -p /data && chown node:node /data
ENV FATTURE_HOST=0.0.0.0 FATTURE_DATA_DIR=/data PORT=4010
VOLUME /data
USER node
EXPOSE 4010
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1:4010/health || exit 1
CMD ["node", "server.mjs"]
