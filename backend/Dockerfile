FROM rust:1-slim-bookworm AS build
WORKDIR /app

# Cache dependency builds separately from source changes.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo "fn main() {}" > src/main.rs \
    && cargo build --release \
    && rm -rf src

COPY src ./src
COPY migrations ./migrations
COPY .sqlx ./.sqlx

# sqlx's query! macros normally check queries against a live DATABASE_URL at
# compile time - SQLX_OFFLINE makes them read the committed .sqlx cache
# instead (regenerate it with `cargo sqlx prepare` after query changes).
ENV SQLX_OFFLINE=true
RUN touch src/main.rs && cargo build --release

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/target/release/backend /usr/local/bin/backend
EXPOSE 3000
CMD ["backend"]
