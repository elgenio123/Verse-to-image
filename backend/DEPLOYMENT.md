# Deployment guide

Commands run from the repository root unless stated otherwise. The application runs on one server with Docker; it does not require RDS, S3, Redis, a load balancer, or an external hosting platform.

## Server requirements

- An existing **Amazon Linux 2023 x86_64** EC2 instance with an associated Elastic IPv4 address.
- A sudo-capable SSH user, usually `ec2-user`, and its private key.
- TCP **22** allowed from your administrator IP; TCP **80 and 443** reachable for the application and certificate validation.
- Outbound HTTPS for image pulls, certificate renewal, OpenRouter, and Telegram.
- Enough EBS space for images, persistent data, swap, and backups; 20–30 GB is a practical starting allocation, subject to your account allowance.

Keep ports 3000, 5432, and 5678 closed in the security group. A domain and DNS configuration are unnecessary.

For a 1 GiB instance, use prebuilt images and configure swap. Check `swapon --show` first. On a new instance without swap:

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Swap uses disk space and I/O; it does not guarantee that every workload fits a 1 GiB host. Prefer a larger eligible instance when available.

## Deploy over SSH

Install Node.js 20.20+ or 22 on your workstation, then provide the instance address, key path, and username:

```bash
bash backend/scripts/deploy.sh YOUR_ELASTIC_IP /path/to/ec2.pem ec2-user
```

The script configures `.env`, installs Docker and Compose on the server, uploads the project, and starts it in `/opt/daily-word`. It does not create AWS resources. First-time configuration prints the application administrator password once.

Deployment prints each installation stage and streams download and build progress. Source builds run the backend and frontend sequentially to reduce memory pressure.

Open `https://YOUR_ELASTIC_IP`. Subsequent deployments preserve passwords, encryption keys, databases, and stored images. Keep the same `.env` for an existing server; deployment refuses to replace a different application encryption key.

The proxy uses Caddy's short-lived ACME profile for a publicly trusted Elastic-IP certificate. Keep ports 80/443 reachable and retain the Caddy data volume for renewal. The deployment script checks the HTTPS response before reporting success. See [Let's Encrypt IP certificates](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability) and [Caddy ACME issuer configuration](https://caddyserver.com/docs/caddyfile/directives/tls#issuers).

For temporary HTTP diagnostics, add `--http`. Public HTTP supports downloads but cannot provide native browser image sharing. Return to the default HTTPS deployment for phone sharing.

## Build locally and upload images

For a small EC2 instance, build on your computer and transfer the finished images over SSH:

```bash
bash backend/scripts/deploy.sh YOUR_ELASTIC_IP /path/to/ec2.pem ec2-user --local-build
```

This requires Docker with Buildx and Compose on your computer. It builds both application images for `linux/amd64`, compresses them, uploads the archive, and loads it on EC2. The server only pulls PostgreSQL and n8n, then starts the application with `--no-build`. No image registry or server Buildx installation is needed. Image transfers can take several minutes; SCP displays their progress. Temporary local archives are removed afterward.

## Deploy prebuilt images from a registry

Build on a workstation or CI machine with Docker Buildx and registry access:

```bash
docker login ghcr.io
bash backend/scripts/build-images.sh ghcr.io/YOUR_ACCOUNT 1.0.1
```

Configure the deployment if `.env` does not exist yet:

```bash
node backend/scripts/configure.mjs --origin https://YOUR_ELASTIC_IP
```

Add the two image values printed by the build script to `.env`:

```dotenv
API_IMAGE=ghcr.io/YOUR_ACCOUNT/daily-word-api:1.0.1
WEB_IMAGE=ghcr.io/YOUR_ACCOUNT/daily-word-web:1.0.1
```

Then deploy:

```bash
bash backend/scripts/deploy.sh YOUR_ELASTIC_IP /path/to/ec2.pem ec2-user --prebuilt
```

This pulls images and starts Compose with `--no-build`; the server does not compile the project. The build script publishes `linux/amd64` images to your registry. For a private registry, authenticate the server's Docker daemon first. Use immutable tags or digests and keep the source, migrations, and workflows at the matching release.

Both `--prebuilt` and `--local-build` skip server Buildx installation. Choose one of these modes per deployment.

## Manual server setup

Copy the matching source to the server and install Docker, Compose, and Node.js. Configure once:

```bash
node backend/scripts/configure.mjs --origin https://YOUR_ELASTIC_IP
docker compose up -d --build
docker compose ps
```

If `.env` already exists, use `--update-origin` to change its address while preserving secrets. Initial builds require Internet access to install locked dependencies and both scripture corpora. Valid installed scripture data is reused. Startup applies database migrations and imports the supplied n8n workflows automatically.

Local Docker mode uses `compose.local.yaml`, `http://localhost:5173`, and loopback-only port bindings. The local helper saves this selection in `.env`; the EC2 deployment script switches back to the production Compose file. To return to local mode:

```bash
bash backend/scripts/start-local.sh --port 5173
```

## Configuration and access

Provider keys belong in the application's private **Settings**, not deployment environment variables. Save the OpenRouter key and models, then test the connection. Save the Telegram bot token and destination chat ID, then use **Send test image**. The bot must have permission to post to that chat.

The generated `.env` contains these server-only values:

| Variable | Purpose |
| --- | --- |
| `APP_ORIGIN`, `SITE_ADDRESS`, `TLS_SERVER_NAME` | Browser origin and proxy address |
| `ADMIN_PASSWORD_HASH` | Application administrator password hash |
| `APP_ENCRYPTION_KEY` | Encryption of saved provider credentials |
| `N8N_ENCRYPTION_KEY` | Encryption of n8n credentials |
| `INTERNAL_TOKEN` | Authentication between n8n and the internal service |
| `POSTGRES_PASSWORD` | PostgreSQL administrator password |
| `APP_DB_PASSWORD`, `N8N_DB_PASSWORD` | Separate application and n8n database credentials |
| `API_IMAGE`, `WEB_IMAGE` | Optional prebuilt image references |
| `N8N_HEAP_MB`, `N8N_MEMORY_LIMIT` | Optional server memory overrides |

Keep `.env` mode 0600 and retain both encryption keys with your backups. Use the generated database passwords; custom passwords must be URL-safe or encoded correctly for connection strings. The API also requires `DATABASE_URL` when run outside Compose. Compose supplies it internally.

The n8n editor binds to server loopback on port 5678. Access it through SSH:

```bash
ssh -i /path/to/ec2.pem -L 5678:127.0.0.1:5678 ec2-user@YOUR_ELASTIC_IP
```

Open `http://localhost:5678` and create the n8n owner account on first access. This account is separate from the application administrator. Never expose the editor publicly.

To reset the application password:

```bash
node backend/scripts/reset-password.mjs
docker compose up -d --force-recreate api
docker compose exec -T postgres psql -U postgres -d verse_cards -c 'DELETE FROM sessions;'
```

## Workflows and delivery

`backend/workflows/` contains the dispatcher and health-check workflows. n8n owns scheduling and step sequencing; the Node service handles database transactions, provider calls, composition, and storage. Changed workflow files are imported on n8n restart; unchanged files preserve editor changes.

The dispatcher checks saved settings every minute and processes one job at a time. Schedule changes require no workflow editing. Daily date reservations prevent duplicates and catch up missed scheduled dates after downtime. Paused schedules stay paused. Daily palettes use the scheduled local date and an installation-specific seeded shuffle, so they stay consistent through restarts and avoid consecutive repeats. Each card saves its selected palette.

Summaries stop for private review before image generation. Previews use local backgrounds, stay private, and never trigger Telegram. Ready cards and image files are saved before delivery. Telegram captions stay within its length limit; the full text remains on the image.

A failed Telegram delivery can retry the saved JPEG without a new AI call. After an interrupted send, check the destination before confirming a retry: Telegram cannot guarantee idempotent photo sends. Interrupted AI generations require explicit retry because the first request may already have been billed. Existing finished cards remain available.

### Incoming Telegram requests

The dispatcher polls Telegram before claiming a generation job. This uses the [Telegram getUpdates API](https://core.telegram.org/bots/api#getupdates), so incoming requests need no public webhook, domain, or additional port. Only the configured user, in a private chat, can submit requests. Replies go to that originating private chat even when daily delivery targets a group or channel.

Migration `006_telegram_requests.sql` stores the receiver cursor, request identities, reply states, and originating chat. Update processing and cursor changes commit together; repeated updates cannot create extra cards. This state is included in the normal application database backup. Completed request metadata is retained for saved-photo routing; original summary source text is cleared after successful summarization. Cards created by the bot are private until explicitly published in the app.

After deploying workflow changes, recreate n8n so the existing startup importer publishes the updated dispatcher:

```bash
docker compose up -d --no-build --no-deps --force-recreate --wait n8n
```

The receiver starts automatically with the saved bot token and numeric private destination. For a group or channel destination, set your personal numeric Telegram user ID in Settings to authorize your private chat. An existing webhook or another update consumer can prevent polling. The receiver reports conflicts in Settings and does not remove another integration's webhook. Give localhost and EC2 separate bots if both installations are running. Telegram keeps unread updates for at most 24 hours; requests already accepted by the application remain in PostgreSQL.

The bot resolves English and French references from the offline Bible, then sends the passage to the configured summary model. Both references and pasted text automatically proceed from the two-sentence summary to image generation; app-created summary drafts still require review. Queue acknowledgements, error notices, and status replies are separate from saved-image delivery. Interrupted image sends require explicit confirmation before retrying. These paths are covered with simulated provider responses; a live bot round trip still needs checking after deployment.

## Backup and restore

Run with Docker access, using `sudo bash` if required:

```bash
bash backend/scripts/backup.sh /path/to/backup-directory
```

The script briefly stops application writers, dumps both databases, and backs up images, n8n state, TLS state, `.env`, Compose, and workflow/bootstrap files. It records checksums and a completion marker, then restarts the services.

Backups contain passwords and **both encryption keys**. Encrypt them and copy them off the instance to storage you control. Retain the matching release source and image tags. Do not use `docker compose down -v` on a live deployment; it deletes persistent volumes.

Test recovery on a separate host with Docker and the matching release installed. Pull or build the required images before restoring:

```bash
bash backend/scripts/restore.sh /path/to/backup-directory --replace-data
```

Restoration **replaces the target databases, images, n8n state, TLS state, and configuration**. The script validates checksums, restores the original credentials, and starts the stack without building. Confirm administrator access, saved settings, a private image, the schedule, and delivery afterward. Never combine a database backup with newly generated encryption keys.

## Monitoring and resources

```bash
docker compose ps
docker compose logs --tail=50 api n8n proxy
bash backend/scripts/measure-memory.sh 60 > memory.csv
free -m
```

Container limits are API **256 MiB**, n8n **768 MiB**, PostgreSQL **160 MiB**, and Caddy **48 MiB**. Their combined limit exceeds 1 GiB; these are ceilings, not reserved memory. Generation concurrency is one. n8n execution payload saving is disabled and retained metadata is pruned to 24 hours/100 entries. Logs are capped; monitor image and backup disk usage separately.

A local Docker measurement on **2026-12-01**, after French lookup, a private preview, and browser checks, reported API **118.6 MiB**, n8n **418.7 MiB**, PostgreSQL **64.32 MiB**, and Caddy **22.8 MiB**: approximately **624.4 MiB combined**. This is a warm snapshot, not peak memory; it excludes the host OS, Docker daemon, and browser test process. Measure again on EC2 during generation and upload.

Local validation covers startup, French lookup, private preview generation through n8n, image compression, and desktop/mobile browser layouts. EC2 deployment, public certificate issuance/renewal, peak memory during live AI artwork, real Telegram delivery, native phone WhatsApp sends, and a Docker backup/restore cycle remain unverified.

### Deployment troubleshooting

After the Compose version is printed, a source-build installation checks Buildx. Versions older than the project's pinned `v0.26.1`, including Amazon Linux's `0.12.2-m.2`, are upgraded. The download is approximately 68 MB from GitHub. The installer displays a progress bar, limits connection and transfer time, and retries once. A stalled transfer produces a download error identifying the tool. Check the instance's outbound HTTPS access and DNS for GitHub release assets. Existing credentials and encryption keys are retained.

If a build stops, its last stage identifies the backend or frontend. Deployment checks Docker daemon responsiveness, reports memory and disk space, and gives source builds a 20-minute limit per image. Source builds use the default builder after a bounded readiness check. A reported Buildx version alone does not establish the cause of a stalled build. Check `free -m`, `swapon --show`, and `df -h` on the server. Use `--local-build` to move compilation off EC2.

The SSH post-quantum warning concerns the negotiated key exchange; it does not indicate that Docker failed. See [OpenSSH's guidance](https://www.openssh.org/pq.html) for server SSH configuration.

## Costs

AWS eligibility depends on your account, region, plan, instance, and current allowances. This deployment assumes you select an eligible instance yourself; a small instance does not imply a zero bill. Check EC2, EBS, public IPv4, bandwidth, snapshots, and burst-credit charges in the [AWS Free Tier documentation](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html) and your billing console.

OpenRouter image and text-model usage is billed separately from AWS. Local backgrounds avoid image-model charges; passage summaries still incur text-model usage. Connection checks do not buy images, and retrying saved-photo delivery does not regenerate artwork.
