# Official Zone01 Rust runtime: provides the piscine test crates, the strict
# isolate.sh wrapper, and a warm crates.io cache for offline builds.
FROM ghcr.io/01-edu/test-rust:latest AS rust-tests

FROM node:20-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

# The same Render service compiles and executes both Java and Rust exercises.
# build-essential provides the C linker/assembler that rustc and cargo require.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    openjdk-17-jdk-headless \
    build-essential \
    ca-certificates \
    curl \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 10001 runner \
  && useradd --system --uid 10001 --gid runner \
    --create-home --home-dir /home/runner --shell /usr/sbin/nologin runner

# Pre-build the default Class Data Sharing archive so short-lived `java`
# executions skip most class loading work (roughly halves cold start).
RUN java -Xshare:dump

# Debian bookworm only ships rustc 1.63, which cannot compile the official test
# crates (edition 2024 / Cargo.lock v4). Install a current stable toolchain.
ENV RUSTUP_HOME=/opt/rustup \
    CARGO_HOME=/opt/cargo \
    PATH=/opt/cargo/bin:${PATH}

RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
  | sh -s -- -y --profile minimal --default-toolchain stable --no-modify-path

# Prune stale toolchains from the official image (rustup downloads its own) and
# keep only the test suite and the crates.io cache.
COPY --from=rust-tests /app/tests /opt/rust-tests/tests
COPY --from=rust-tests /app/isolate.sh /opt/rust-tests/isolate.sh
COPY --from=rust-tests /usr/local/cargo/registry /opt/cargo/registry

RUN chmod 755 /opt/rust-tests/isolate.sh \
  && chown -R runner:runner /opt/cargo /opt/rustup /opt/rust-tests

WORKDIR /app
COPY package.json server.js ./

ENV NODE_ENV=production \
    PORT=8080 \
    RUST_TESTS_ROOT=/opt/rust-tests

EXPOSE 8080

USER runner

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
