# Build the t3 CLI from the blood workspace first:
#   blood build connect.cli.main --release -o .build/t3
# then build this image from the deploy/ directory:
#   docker build -f directory/Dockerfile --build-arg T3_BIN=../.build/t3 -t t3-connect-directory .
FROM debian:bookworm-slim
ARG T3_BIN=t3
RUN useradd --system --uid 65532 --home-dir /nonexistent --shell /usr/sbin/nologin t3connect \
    && mkdir -p /var/lib/t3-connect \
    && chown t3connect:t3connect /var/lib/t3-connect
COPY ${T3_BIN} /usr/local/bin/t3
RUN chmod 0755 /usr/local/bin/t3
USER 65532:65532
EXPOSE 8787/tcp
VOLUME ["/var/lib/t3-connect"]
ENTRYPOINT ["/usr/local/bin/t3", "directory", "serve"]
CMD ["--listen", "0.0.0.0:8787", "--db", "/var/lib/t3-connect/statev2.sqlite"]
