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

# curl is only here so the container has a health check, which is what lets
# the launcher wait for a ready app instead of opening an empty page.
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=build /src/target/*.jar app.jar

EXPOSE 8080

# The prod profile carries the multipart limits. Without it Spring's 1MB
# default rejects ordinary CHS workbooks, and the dev profile would instead
# expose the /api/pdf-demo and /api/cases/preview endpoints.
CMD ["java", "-jar", "app.jar", "--spring.profiles.active=prod"]

HEALTHCHECK --interval=10s --timeout=5s --start-period=40s --retries=18 \
  CMD curl -fsS http://127.0.0.1:8080/api/health > /dev/null
