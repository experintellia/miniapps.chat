# Our copy of the Delta Chat login bot (README.md). Build from the repository root:
#   docker build loginbot
FROM rust:1-bookworm AS build
# the version of github.com/deltachat-bot/deltachat-loginbot we run; patches/ goes on top
ARG LOGINBOT_COMMIT=74c8e771632ba2e7d3c12c5c6b68254055ebdd9a
COPY patches /patches
RUN git clone https://github.com/deltachat-bot/deltachat-loginbot /src && cd /src \
 && git checkout --detach "$LOGINBOT_COMMIT" && git apply --verbose /patches/*.patch
WORKDIR /src
RUN cargo build --release --locked && cp target/release/deltachat-loginbot /deltachat-loginbot

FROM debian:bookworm-slim
RUN groupadd --gid 1000 loginbot && useradd --uid 1000 --gid 1000 --no-create-home --shell /usr/sbin/nologin loginbot \
 && mkdir /data && chown 1000:1000 /data
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /deltachat-loginbot /usr/local/bin/deltachat-loginbot
COPY --from=build /src/LICENSE /usr/share/doc/deltachat-loginbot/LICENSE
COPY static /static
COPY entrypoint.sh /entrypoint.sh
# Dokku reads app.json (the health check) from the image's working directory
WORKDIR /
COPY app.json /app.json
USER 1000:1000
VOLUME /data
EXPOSE 8080
STOPSIGNAL SIGTERM
ENTRYPOINT ["/bin/sh", "/entrypoint.sh"]
