FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /src
COPY backend/pom.xml .
COPY backend/src src
RUN mvn -B package

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jre-headless ca-certificates fonts-dejavu-core tini \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node /app/backend /var/lib/evacsense
WORKDIR /app
COPY --from=build /src/target/evacsense-backend-1.0.0.jar backend/evacsense.jar
COPY tools/start-local.cjs tools/campuses.cjs tools/
ENV PORT=8080 EVACSENSE_DATA_DIR=/var/lib/evacsense
EXPOSE 8080
USER node
HEALTHCHECK --start-period=60s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "tools/start-local.cjs", "--hosted"]
