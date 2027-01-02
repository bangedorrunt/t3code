# Build p2p-relay from the pinned blood-p2p rev first:
#   blood build p2p_relay_srv.main --release -o .build/p2p-relay
# then build this image from the deploy/ directory:
#   docker build -f relay/Dockerfile --build-arg P2P_RELAY_BIN=../.build/p2p-relay -t t3-connect-relay .
FROM debian:bookworm-slim
ARG P2P_RELAY_BIN=p2p-relay
RUN useradd --system --uid 65532 --home-dir /nonexistent --shell /usr/sbin/nologin t3connect
COPY ${P2P_RELAY_BIN} /usr/local/bin/p2p-relay
RUN chmod 0755 /usr/local/bin/p2p-relay
USER 65532:65532
EXPOSE 8080/tcp 3478/udp
ENTRYPOINT ["/usr/local/bin/p2p-relay"]
