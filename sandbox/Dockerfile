FROM alpine:3.21

RUN apk add --no-cache \
    nodejs \
    python3 \
    g++ \
    openjdk17-jdk \
    && addgroup -g 10001 -S sandbox \
    && adduser -u 10001 -S -G sandbox sandbox

WORKDIR /workspace
USER 10001:10001
