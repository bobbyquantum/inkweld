---
id: docker
title: Docker Deployment
description: Deploy Inkweld using Docker - the recommended approach for most users.
sidebar_position: 1
---

# Docker Deployment

Docker is the **recommended deployment method** for Inkweld. It packages everything into a single container that's easy to deploy, update, and maintain.

## Quick Start

Get Inkweld running in under a minute:

```bash
docker run -d \
  --name inkweld \
  -p 8333:8333 \
  -v inkweld_data:/data \
  -e SESSION_SECRET=$(openssl rand -hex 32) \
  -e WEBAUTHN_RP_ID=localhost \
  -e ALLOWED_ORIGINS=http://localhost:8333 \
  ghcr.io/bobbyquantum/inkweld:latest
```

Then open [http://localhost:8333](http://localhost:8333) in your browser.

:::warning[Set these for any real deployment]
The image runs with `NODE_ENV=production`. Set `SESSION_SECRET` (32+ characters) and `WEBAUTHN_RP_ID` yourself. If `DATABASE_KEY` and `SESSION_SECRET` are both missing, the image generates a key the first time and keeps it in `/data/.inkweld-key`, so keep the `/data` volume. If `WEBAUTHN_RP_ID` is missing, passkeys use the host name of the first `ALLOWED_ORIGINS` entry. `localhost` is fine for a local trial. For a real domain, set `WEBAUTHN_RP_ID` to your hostname (for example `inkweld.example.com`, no protocol or port) and `ALLOWED_ORIGINS` to the full public URL. **`WEBAUTHN_RP_ID` cannot be changed after users register passkeys**, so choose it before anyone signs up.
:::

:::tip[First User is Admin]
The first user to register becomes the administrator automatically.
:::

## Deployment Wizard

For a guided setup experience, use the interactive deployment wizard:

```bash
git clone https://github.com/bobbyquantum/inkweld.git
cd inkweld
bun run deploy
```

Select **Docker** and the wizard will:

- ✅ Check Docker installation
- ✅ Ask for the port, public URL, user approval and GitHub settings, and generate a session secret
- ✅ Write a `.env` file in the current directory
- ✅ Build the image from the cloned source as `inkweld:local` (it does not pull the published image)
- ✅ Create the `inkweld_data` volume
- ✅ Start a container named `inkweld-backend` (use that name in the `docker` commands below)
- ✅ Display access instructions

:::note
When the wizard asks for a database type, choose **SQLite**. It is the only database the server supports.
:::

To run the published image instead, follow the manual steps below.

## Deploy Script

The repository includes `deploy.sh` (Linux and macOS) and `deploy.ps1` (Windows PowerShell). Both pull the published image from GitHub Container Registry, so they need no build tools.

```bash
export GITHUB_REPOSITORY_OWNER=bobbyquantum   # or your fork's owner
export SESSION_SECRET="$(openssl rand -hex 32)"
export WEBAUTHN_RP_ID=your-domain.com
export ALLOWED_ORIGINS=https://your-domain.com

./deploy.sh

# Or pin a version and port
IMAGE_TAG=1.0.0-beta.11 PORT=8080 ./deploy.sh
```

On Windows PowerShell:

```powershell
$env:SESSION_SECRET = "<output of openssl rand -hex 32>"
$env:WEBAUTHN_RP_ID = "your-domain.com"
$env:ALLOWED_ORIGINS = "https://your-domain.com"

.\deploy.ps1 -GitHubRepositoryOwner bobbyquantum -ImageTag 1.0.0-beta.11 -Port 8080
```

`GITHUB_REPOSITORY_OWNER` is required and names the account whose image is pulled. `IMAGE_TAG` defaults to `latest`; image tags have no leading `v` (the release `v1.0.0-beta.11` is the image `1.0.0-beta.11`). Pin a specific tag in production so you control when upgrades happen. Set `WEBAUTHN_RP_ID` before anyone registers a passkey, because it cannot be changed afterwards.

## Manual Setup

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) installed and running
- Port 8333 available (or choose a different port)

### Step 1: Create Environment File

Create a `.env` file with your configuration:

```bash
# Required
SESSION_SECRET=<run: openssl rand -hex 32>

# Required in production (the Docker image sets NODE_ENV=production).
# Your public hostname only: no protocol, no port. Cannot be changed once
# users have registered passkeys.
WEBAUTHN_RP_ID=localhost

# Every URL users open Inkweld from (CORS and passkey origin check)
ALLOWED_ORIGINS=http://localhost:8333

# Optional - customize these as needed
USER_APPROVAL_REQUIRED=true
GITHUB_ENABLED=false
```

Generate a secret with `openssl rand -hex 32`. When you change the host port, change the left-hand side of `-p` (for example `-p 9000:8333`) and leave `PORT` out of the `.env` file: the image's health check expects the server on 8333 inside the container.

:::warning[Keep SESSION_SECRET Safe]
The `SESSION_SECRET` signs session tokens and encrypts secrets stored in the database, such as API keys saved in Admin → Settings. If you change it, everyone is signed out and those stored secrets become unreadable. Use a strong, random value and keep it secure.
:::

:::tip[Pin an image tag in production]
`:latest` only moves when a release is published (during the 1.0 beta it follows the betas, like `:beta`) and `:dev` follows `main`. For production, pin a specific release tag so an upgrade happens only when you choose.
:::

### Step 2: Run the Container

**Using the pre-built image (recommended):**

```bash
docker run -d \
  --name inkweld \
  -p 8333:8333 \
  -v inkweld_data:/data \
  --env-file .env \
  ghcr.io/bobbyquantum/inkweld:latest
```

**Building from source:**

```bash
git clone https://github.com/bobbyquantum/inkweld.git
cd inkweld
docker build -t inkweld:local .
docker run -d \
  --name inkweld \
  -p 8333:8333 \
  -v inkweld_data:/data \
  --env-file .env \
  inkweld:local
```

### Step 3: Verify Installation

Check that Inkweld is running:

```bash
# Check container status
docker ps

# View logs
docker logs inkweld

# Test health endpoint
curl http://localhost:8333/api/v1/health
```

You should see:

```json
{
  "status": "ok",
  "timestamp": "2026-01-01T12:00:00.000Z",
  "uptime": 1.23,
  "version": "1.0.0-beta.1",
  "protocolVersion": 2,
  "minClientVersion": "0.1.0"
}
```

The exact `version` and protocol numbers depend on the release you run.

## Docker Compose

For production deployments, use Docker Compose for easier management:

```yaml title="docker-compose.yml"
services:
  inkweld:
    image: ghcr.io/bobbyquantum/inkweld:latest
    container_name: inkweld
    restart: unless-stopped
    ports:
      - '8333:8333'
    environment:
      - NODE_ENV=production
      - SESSION_SECRET=${SESSION_SECRET:?SESSION_SECRET is required}
      # Public hostname only (no protocol/port). Cannot be changed once users
      # have registered passkeys.
      - WEBAUTHN_RP_ID=${WEBAUTHN_RP_ID:-localhost}
      - ALLOWED_ORIGINS=${ALLOWED_ORIGINS:-http://localhost:8333}
      - USER_APPROVAL_REQUIRED=${USER_APPROVAL_REQUIRED:-true}
      # Set to true when a reverse proxy sits in front (see below)
      - TRUST_PROXY=${TRUST_PROXY:-false}
    volumes:
      - inkweld_data:/data
    healthcheck:
      test: ['CMD', 'curl', '-f', 'http://localhost:8333/api/v1/health']
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 10s

volumes:
  inkweld_data:
```

Put the values in a `.env` file next to `docker-compose.yml` (Compose reads it automatically):

```bash
SESSION_SECRET=<output of: openssl rand -hex 32>
WEBAUTHN_RP_ID=inkweld.yourdomain.com
ALLOWED_ORIGINS=https://inkweld.yourdomain.com
```

Start with:

```bash
docker compose up -d
```

The repository also ships `compose.yaml` (builds the image from source) and `compose.deploy.yaml` (pulls the published image); the deploy script above uses the second one.

## Plain HTTP in a Home Network

On a home network you can also open the server without https, for example as `http://192.168.1.20:8333`. Add that address to `ALLOWED_ORIGINS`. Browsers keep some features for `https://` pages and for `localhost`, so three things don't work there:

- **Passkeys.** Sign-in with a password is off by default, so set [`PASSWORD_LOGIN_ENABLED=true`](../configuration.md#password_login_enabled).
- **Installing Inkweld as an app.**
- **Opening Inkweld while the server can't be reached.** A window that is already open keeps working.

For these, put a reverse proxy with a certificate in front, as described next.

## Reverse Proxy Setup

For production, run Inkweld behind a reverse proxy like Nginx or Caddy to handle SSL/TLS. When you do:

- Set `ALLOWED_ORIGINS` to the public `https://` URL and `WEBAUTHN_RP_ID` to its hostname.
- Set `TRUST_PROXY=true` so rate limiting and audit logs use the real client IP from `X-Forwarded-For`. Only do this when the proxy is the only way to reach the container (for example, publish the port as `-p 127.0.0.1:8333:8333`); otherwise clients can forge the header and escape the login rate limit.

### Nginx Example

```nginx
server {
    listen 443 ssl http2;
    server_name inkweld.yourdomain.com;

    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    location / {
        proxy_pass http://localhost:8333;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### Caddy Example

```caddy
inkweld.yourdomain.com {
    reverse_proxy localhost:8333
}
```

Caddy automatically provisions SSL certificates via Let's Encrypt.

## Updating

:::danger[Check first where your texts are]
Up to 1.0.0-beta.11, `.env.example` set `DATA_PATH=./data`. An installation whose `.env` file was copied from it keeps all texts and pictures inside the container instead of the data volume, and an update deletes them. Before you update, run:

```bash
docker exec inkweld sh -c 'find /app /home /tmp -xdev -name .yjs -o -name \*.db'
```

- **It prints nothing at all**: everything is in the volume, go on.
- **It prints paths**: [move the texts into the volume](#moving-texts-into-the-volume) first. Until then don't run `docker compose up`, `docker compose down`, `docker rm`, `deploy.sh` or `deploy.ps1`, and turn off tools that update containers on their own, such as Watchtower. Stopping and starting the container is safe, unless it was started with `--rm`.
- **It prints an error**: the container has another name (`docker ps` lists it) or is not running. Don't update yet.

A container made by the deployment wizard is called `inkweld-backend`.
:::

To update to the latest version:

```bash
# Pull latest image
docker pull ghcr.io/bobbyquantum/inkweld:latest

# Stop and remove current container
docker stop inkweld
docker rm inkweld

# Start with new image
docker run -d \
  --name inkweld \
  -p 8333:8333 \
  -v inkweld_data:/data \
  --env-file .env \
  ghcr.io/bobbyquantum/inkweld:latest
```

Or with Docker Compose:

```bash
docker compose pull
docker compose up -d
```

:::tip[Data Persistence]
Your data is stored in the `inkweld_data` volume and persists across container updates. Database migrations run automatically on startup.
:::

:::warning[Going back to an older version]
Make a [backup](#backup-and-restore) before you update. Versions up to 1.0.0-beta.11 don't know the choices, passages and story steps of a [visual novel](/user-guide/writing/visual-novels): they delete them from every chapter that someone opens, for everyone in the project. Once visual novels are in use, don't go back to one of those versions. If you have to, restore the backup made before the update.
:::

If the updated container exits at startup, check `docker logs inkweld` (see [Troubleshooting](#container-wont-start)). An install that never set `SESSION_SECRET` or `DATABASE_KEY` gets a generated key in `/data/.inkweld-key` on its first start with 1.0.0-beta.5 or later: everyone signs in again once, and settings stored encrypted move to the new key automatically.

Windows in which Inkweld was open during the update still run the old version. Over https they offer to update. If you open Inkweld over plain `http://`, reload them yourself: pages they hadn't opened before don't open any more.

### Moving texts into the volume

Only needed when the check above prints paths. Run the three steps one after another, and stop if one of them prints an error.

1. Stop the container, but don't remove it:

   ```bash
   docker stop inkweld
   ```

2. Copy the texts out of the container. `/app/data` is the part before the user names in the paths that the check printed:

   ```bash
   docker cp inkweld:/app/data/. ./inkweld-rescue
   ```

3. Copy them into the volume:

   ```bash
   docker run --rm --volumes-from inkweld -v "$(pwd)/inkweld-rescue:/rescue" alpine sh -c '
     ls -A /rescue | grep -q . || { echo The folder inkweld-rescue is empty. Nothing was changed.; exit 1; }
     if [ -e /data/yjs ]; then mv /data/yjs /data/yjs-before-$(date +%Y%m%d-%H%M%S) || exit 1; fi
     cp -a /rescue /data/yjs && chown -R 1000:1000 /data/yjs || exit 1
     if [ -e /data/yjs/inkweld.db ] && [ ! -e /data/sqlite.db ]; then mv /data/yjs/inkweld.db /data/sqlite.db; fi
     echo The texts are in the volume now.'
   ```

The last line has to be `The texts are in the volume now.` Then delete the lines `DATA_PATH` and `DB_PATH` from your `.env` file and update right away, as described above. Don't start the old container again. If it was started, repeat all three steps, because it writes to the old place.

Keep the `inkweld-rescue` folder until you have opened your projects and seen your texts.

## Backup and Restore

### Creating Backups

This stops the container, packs its data volume into a file in the current folder and starts the container again:

```bash
docker stop inkweld
docker run --rm --volumes-from inkweld -v "$(pwd):/backup" alpine sh -c '
  f=/backup/inkweld-backup-$(date +%Y%m%d).tar.gz
  tar czf $f /data && tar tzf $f | grep -x -e data/sqlite.db -e data/yjs/'
docker start inkweld
```

In between it has to print both `data/sqlite.db` (accounts and projects) and `data/yjs/` (texts and pictures). If `data/yjs/` is missing, your texts are not in the volume: see [Updating](#updating).

`inkweld` is the container's name; the deployment wizard calls it `inkweld-backend`. On Windows, use PowerShell. Keep a copy of your `.env` file with the backups, because it is not in them.

:::warning[Backups made with an older version of this page]
The command used to name the volume, `-v inkweld_data:/data`. With Docker Compose the volume has a longer name, such as `inkweld_inkweld_data`, so the command packed an empty folder without an error. Look into the backups you have: `tar tzf <file name>` has to list both `data/sqlite.db` and `data/yjs/`.
:::

### Restoring from Backup

Run this in the folder of the backup, with its name in the place of `inkweld-backup-YYYYMMDD.tar.gz`. It checks the backup, packs the present data into another file, and only then replaces it:

```bash
docker stop inkweld
docker run --rm --volumes-from inkweld -v "$(pwd):/backup" alpine sh -c '
  tar tzf /backup/$1 >/tmp/list && grep -q ^data/. /tmp/list || { echo $1 is missing, damaged or empty. Nothing was changed.; exit 1; }
  tar czf /backup/inkweld-before-restore-$(date +%Y%m%d-%H%M%S).tar.gz /data || exit 1
  rm -rf /data/* /data/.[!.]*
  tar xzf /backup/$1 -C / && echo $1 is restored.' - inkweld-backup-YYYYMMDD.tar.gz
docker start inkweld
```

The file with the data from before is called `inkweld-before-restore-<date and time>.tar.gz`. On a new machine, first start Inkweld as described above, with your old `.env` file, then restore.

Don't unpack a backup over the present data. The two would mix, and chapters deleted since the backup would stay deleted.

A backup is for a lost disk or a failed update, not for bringing back a single chapter. Browsers keep a copy of each project, and send what is newer in it, deletions included, to the server a few seconds after the project is opened there again. So if something was written after the backup, open the project once in each browser it was written in. To bring back a chapter, look into the project's [Trash](/user-guide/organizing/documents#the-trash) or restore one of its [snapshots](/user-guide/writing/snapshots).

## Troubleshooting

### Container won't start

Check the logs for errors:

```bash
docker logs inkweld
```

Common issues:

- **Port already in use**: Change the port mapping (e.g., `-p 9000:8333`)
- **`could not be written`** (from the image's start-up script): `/data` is not writable, so no key could be generated. Mount a writable volume at `/data`, or set `SESSION_SECRET`.
- **`must be at least 32 characters`**, **`is set to the built-in development key`** or **`is set to a sample value from the Inkweld documentation`**: Add `-e SESSION_SECRET=<output of openssl rand -hex 32>` and keep the value. If you also set `DATABASE_KEY`, it is the one used, so the same applies to it. If the server ran without a secret of its own before, setting one signs everyone out once; settings stored encrypted move to the new key automatically
- **Passkey sign-in fails with `ALLOWED_ORIGINS contains "*"`**: List the URLs users open Inkweld from in `ALLOWED_ORIGINS` instead of `*`
- **`is not in a volume`**: `DATA_PATH` or `DB_PATH` names a folder inside the container, which the next update would delete. Remove the setting to use the data volume at `/data`, or mount a volume at that path.

### Projects are empty after an update

The texts were stored inside the old container and were deleted together with it (see the warning under [Updating](#updating)). Versions after 1.0.0-beta.11 keep the texts in the data volume. On an older version, first delete the `DATA_PATH` line from your `.env` file and create the container again, or the next update deletes the texts again.

Every browser that has opened a project still has its own copy. On each of them, open Inkweld's home page, press **Sync All**, and then open each project once. This sends the texts and pictures that the browser still has back to the server. Until then, don't clear the data of those browsers. Published files have to be made again.

### The disk was full

While the disk takes nothing, the server keeps what people write in memory and logs `Could not store a change of` with the document's name. Free some space and leave the server running until the log says that the store of the project `takes changes again`, at most half a minute later. What is only in memory is gone if the server stops before that. Every browser still has what was written in it, so open the project there once and press **Sync All** on the home page.

### One project doesn't sync

When the server can't open the texts of a project, the log says `Could not open the LevelDB store at` with the project's folder, and then the reason:

- **`LOCK: Resource temporarily unavailable`**: Another program has the folder open, for example a second Inkweld container with the same volume. Only one server at a time can use a data folder.
- **`Permission denied`**: The files belong to another user, as after copying them back as root. See [Permission denied on data volume](#permission-denied-on-data-volume).
- **`No space left on device`** or **`Read-only file system`**: Free some space, or mount the volume so that the server can write to it.
- **`Corruption`**: Files in the folder are damaged or incomplete, as after a copy made while the server was running. Keep a copy of the folder before you replace it with the one from a [backup](#backup-and-restore).

Once the cause is gone, the project opens again without a restart. What people wrote in the meantime is in their browsers, which then send it.

### WebSocket connection fails

Ensure your reverse proxy is configured to handle WebSocket upgrades (see examples above).

### Permission denied on data volume

The server runs as the unprivileged user `inkweld` (uid 1000) inside the container. A named volume such as `inkweld_data` gets the right owner by itself. If you mount a directory from the host instead, make it writable for that uid:

```bash
sudo chown -R 1000:1000 /path/to/inkweld-data
```

---

## Next Steps

- **[Configure your instance](../configuration)** - Customize authentication, storage, and features
- **[Admin Panel](../admin-guide/overview)** - Manage users and system health from the web UI
- **[Enable AI features](../admin-guide/ai-image-generation)** - Add AI-powered image generation
