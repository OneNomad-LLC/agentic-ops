#!/bin/sh
# Builds the sandbox image and takes the screen viewer out of it for the server to serve.
set -eu
cd "$(dirname "$0")"
image=${SANDBOX_IMAGE:-agentic-ops-sandbox}

docker build -t "$image" .

rm -rf viewer
container=$(docker create "$image")
trap 'docker rm "$container" >/dev/null' EXIT
docker cp -q "$container:/usr/share/kasmvnc/www" viewer
