# The store service as a container image (docs/SERVER.md, "Container image").
# Build from the repository root:  docker build -f server/Dockerfile .
# One image per architecture (amd64, arm64); .github/workflows/service-image.yml builds both natively.
FROM rust:1-slim-bookworm AS build
WORKDIR /src
COPY server/Cargo.toml server/Cargo.lock ./
# cache the dependencies in their own layer
RUN mkdir src && echo 'fn main() {}' > src/main.rs && touch src/lib.rs \
 && cargo build --release --locked && rm -rf src
COPY server/src src
COPY server/static static
# built into the binary too (include_str!, relative to server/src); files from outside server/ must also be
# listed under "paths" in service-image.yml, or changing them doesn't deploy the service
COPY site/submit /site/submit
COPY site/list /site/list
COPY site/viewer.js /site/viewer.js
COPY site/polished.json /site/polished.json
# COPY keeps the files' old times, so touch them or cargo keeps the placeholder build
RUN touch src/main.rs src/lib.rs && cargo build --release --locked && cp target/release/xdcstore /xdcstore

FROM debian:bookworm-slim
# user 1000 owns /data; nothing else in the image is writable by it
RUN groupadd --gid 1000 xdcstore && useradd --uid 1000 --gid 1000 --no-create-home --shell /usr/sbin/nologin xdcstore \
 && mkdir /data && chown 1000:1000 /data
COPY --from=build /xdcstore /usr/local/bin/xdcstore
# Dokku reads app.json (the health check) from the image's working directory
WORKDIR /
COPY server/app.json /app.json
USER 1000:1000
ENV XDCSTORE_LISTEN=0.0.0.0:8080 \
    XDCSTORE_DATA=/data
VOLUME /data
EXPOSE 8080
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=3s CMD ["/usr/local/bin/xdcstore", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/xdcstore"]
