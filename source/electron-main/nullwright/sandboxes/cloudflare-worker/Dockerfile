# The sandbox image. Add the tools your agents need; Nullwright runs `sh -c <command>` here.
FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends bash ca-certificates curl git python3 python3-pip nodejs npm jq \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /workspace
WORKDIR /workspace
CMD ["sleep", "infinity"]
