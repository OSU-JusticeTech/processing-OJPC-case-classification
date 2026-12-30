# Submission API (Spring Boot 4.1 / Java 25 / POI / PDFBox).
# Build context is the repository root: see deploy/docker-compose.yml.

# Build stage. The repository's own Maven wrapper fetches Maven itself, so no
# maven base image is needed and the build uses the version the project pins.
FROM eclipse-temurin:25-jdk AS build

WORKDIR /src
COPY submission/ ./

# mvnw is normalized to LF by submission/.gitattributes, so it runs here.
RUN chmod +x mvnw && ./mvnw -B --no-transfer-progress -DskipTests package

# Runtime stage. If this image tag ever fails to pull, eclipse-temurin:25-jdk
# works identically and is simply larger.
FROM eclipse-temurin:25-jre

WORKDIR /app
COPY --from=build /src/target/*.jar app.jar

EXPOSE 8080

# The prod profile carries the multipart limits. Without it Spring's 1MB
# default rejects ordinary CHS workbooks, and the dev profile would instead
# expose the /api/pdf-demo and /api/cases/preview endpoints.
CMD ["java", "-jar", "app.jar", "--spring.profiles.active=prod"]

# The health check is what lets the launcher wait for a ready app instead of
# opening an empty page. It speaks HTTP over one of bash's own /dev/tcp
# sockets rather than shelling out to curl, because installing curl means
# apt-get, and apt-get means the build fails whenever an Ubuntu mirror is
# mid-sync -- a failure that has nothing to do with this project and that the
# person running the installer can do nothing about. Nothing is added to the
# image: bash, head and grep are already in the base.
#
# Written in exec form on purpose. The shell form runs under /bin/sh, which is
# dash here, and dash has no /dev/tcp.
HEALTHCHECK --interval=10s --timeout=5s --start-period=40s --retries=18 \
  CMD ["/bin/bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/8080 && printf 'GET /api/health HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: close\\r\\n\\r\\n' >&3 && head -n 1 <&3 | grep -q ' 200'"]
