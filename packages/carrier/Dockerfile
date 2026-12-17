FROM node:26-slim
RUN npm install --global pnpm@9.15.9 && mkdir /data && chown node:node /data
WORKDIR /suite
COPY . .
RUN pnpm install --frozen-lockfile --prod --filter @estoc/carrier...
USER node
ENV CARRIER_HOST=0.0.0.0 \
    CARRIER_PORT=8080 \
    CARRIER_DATABASE=/data/carrier.db
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["node", "packages/carrier/src/main.ts"]
