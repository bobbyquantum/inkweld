#!/bin/bash

# Deployment script for Inkweld
# This script deploys using the pre-built image from GitHub Container Registry

set -e

# Default values
GITHUB_REPOSITORY_OWNER="${GITHUB_REPOSITORY_OWNER:-}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
PORT="${PORT:-8333}"

# Check if required environment variables are set
if [[ -z "$GITHUB_REPOSITORY_OWNER" ]]; then
    echo "Error: GITHUB_REPOSITORY_OWNER environment variable is required" >&2
    echo "Example: export GITHUB_REPOSITORY_OWNER=bobbyquantum" >&2
    exit 1
fi

echo "Deploying Inkweld..."
echo "Registry: ghcr.io"
echo "Owner: $GITHUB_REPOSITORY_OWNER"
echo "Image Tag: $IMAGE_TAG"
echo "Port: $PORT"

# Up to 1.0.0-beta.11, .env.example made the server keep its texts in the container
if docker diff inkweld 2>/dev/null | grep '/\.yjs$' >/dev/null; then
    echo "Error: this server keeps its texts inside the container, and an update deletes them." >&2
    echo "Move them first: https://inkweld.org/docs/installation/docker#moving-texts-into-the-volume" >&2
    echo "Then remove the old container with 'docker rm inkweld' and run this script again." >&2
    exit 1
fi

# Pull the latest image first (optional, but recommended)
echo "Pulling latest image..."
docker pull "ghcr.io/${GITHUB_REPOSITORY_OWNER}/inkweld:${IMAGE_TAG}" || echo "Warning: Could not pull image, continuing with local/cached version"

# Deploy using docker compose
echo "Starting deployment..."
GITHUB_REPOSITORY_OWNER="$GITHUB_REPOSITORY_OWNER" \
IMAGE_TAG="$IMAGE_TAG" \
PORT="$PORT" \
docker compose -f compose.deploy.yaml up -d

echo "Deployment complete!"
echo "Inkweld should be available at: http://localhost:${PORT}"
echo ""
echo "To view logs: docker compose -f compose.deploy.yaml logs -f"
echo "To stop: docker compose -f compose.deploy.yaml down" 