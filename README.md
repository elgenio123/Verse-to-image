# Daily Word

A self-hosted scripture card gallery with React/TypeScript/Vite, n8n orchestration, PostgreSQL, OpenRouter artwork, and a small Node/Sharp service. Finished JPEGs are **at most 100,000 bytes**, including the file downloaded, shared to WhatsApp, and sent to Telegram.

There are two independent projects, each with its own `package.json`, lockfile, TypeScript configuration, and Dockerfile. There is no workspace package or cross-project source import.

```text
frontend/                 React app and Caddy static/reverse-proxy image
backend/
  src/                    Authenticated API, queue primitives, providers, Sharp
  migrations/             Versioned PostgreSQL migrations
  assets/                 Scripture, three local backgrounds, licensed fonts
  workflows/              Importable n8n dispatcher and health workflows
  scripts/                Configuration, deployment, backups, restore, measurement
  ops/                    PostgreSQL and n8n container initialization
  tests/                  Database, provider-contract, rendering and API tests
compose.yaml              The complete four-container deployment
```

## Run Docker on localhost

From the project root:

```bash
bash backend/scripts/start-local.sh
```

Open **http://localhost:8080** for the React app and **http://localhost:5678** for the n8n editor. These are the Docker URLs. Port 5173 is only for the separate Vite development server; port 3000 is the API inside Docker and is not published.

If the images have already been built, use `bash backend/scripts/start-local.sh --no-build`. Choose another app port with `--port 8090`. First use generates deployment secrets and prints an administrator password if `.env` is absent; existing EC2 addresses, database, images, password and encryption keys are preserved. The helper saves only the Compose file selection and local port in `.env`. The local Compose override supplies the local HTTP origin and disables certificate issuance for this run, so an Elastic IP configured in `.env` does not redirect localhost requests to the cloud address.

Local mode is saved in `.env` as `COMPOSE_FILE=compose.yaml:compose.local.yaml` and `LOCAL_HTTP_PORT=8080`. After selecting it once, ordinary Compose commands, password-reset restarts, and backup scripts keep local mode. You can run:

```bash
docker compose up -d --build --wait
```

Subsequent local commands also use the saved mode:

```bash
docker compose ps
docker compose logs --tail=50 proxy api n8n
```

The Elastic-IP deployment/configuration command explicitly switches `COMPOSE_FILE` back to `compose.yaml` for EC2. To select local mode again, run the local helper. An explicit `-f` argument or shell `COMPOSE_FILE` can still override the saved selection. Local mode publishes the app and editor to host loopback only. The n8n editor asks you to create its owner account on first use; the React app has its own administrator password from configuration.

Once signed in to the React app, enter your **OpenRouter API key in Settings → OpenRouter**, then save and test the connection. Provider keys are encrypted in PostgreSQL and are not deployment `.env` values. With no key configured, daily AI generation reports a missing-key error; add the key and retry the saved daily card, or enable local artwork in Settings for a free test.

## Deploy to your existing EC2 instance

Create the instance yourself. The scripts do not create AWS infrastructure or need AWS credentials.

Use **Amazon Linux 2023, x86_64**, with an **Elastic IPv4 address associated with the instance** and the `ec2-user` SSH account (or your configured sudo-capable user). Docker installation also handles Amazon Linux systems using `yum`/`amazon-linux-extras`. Allow TCP 22 from your IP and TCP **80 and 443** for the app and certificate validation. Do not open 3000, 5432, or 5678 in the security group. No domain, DNS record, or Route 53 setup is needed.

Provide enough EBS space for Docker images and backups (20–30 GB is a practical starting allocation; verify your own allowance). A 1 GiB instance is a constrained target: use prebuilt images and provide swap; a larger eligible instance is preferable when your account offers one.

On your workstation, with Node 20.20+ or 22 installed:

```bash
bash backend/scripts/deploy.sh YOUR_ELASTIC_IP /path/to/ec2.pem ec2-user
```

The three positional parameters are **Elastic IP address, SSH private key path, and username**. The script generates `.env` if absent, prints your initial administrator password once, installs Docker/Compose if necessary, copies the source, and runs the stack in `/opt/daily-word`. Open **`https://YOUR_ELASTIC_IP`**. Save the password in your password manager. SSH records a new host key on the first connection and rejects changed host keys. Verify the instance fingerprint through AWS before first use when possible.

The reverse proxy is pinned to **Caddy 2.11.8** and explicitly uses Let's Encrypt's `shortlived` ACME profile to obtain a **publicly trusted certificate for the Elastic IP itself**. Certificates last 160 hours and renew automatically using the persistent Caddy volume. Keep the Elastic IP associated and ports 80/443 reachable for initial issuance and renewals. The proxy sets `default_sni` to the public IP so clients connecting without SNI get the correct certificate behind EC2 and Docker NAT. The deploy script waits for a certificate-verified application response before reporting success. [Let's Encrypt IP certificate availability](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability), [Caddy ACME profile configuration](https://caddyserver.com/docs/caddyfile/directives/tls#issuers), [Caddy default SNI](https://caddyserver.com/docs/caddyfile/options#default-sni).

Native WhatsApp image sharing can therefore work over the Elastic IP without a domain, provided the device supports file sharing and the certificate is trusted. Live issuance and phone sharing still need verification on your instance; they could not be tested in this sandbox. Do not bypass a browser certificate warning to test native sharing. If issuance is pending, inspect `sudo docker compose logs proxy` on the server and check the security group, firewall, instance clock and outbound HTTPS access.

On subsequent deployments the script updates `APP_ORIGIN`, `SITE_ADDRESS` and `TLS_SERVER_NAME` for the supplied IP and selects `COMPOSE_FILE=compose.yaml`, while preserving all existing passwords and encryption keys. This also upgrades a previously generated domain/HTTP configuration. The local `.env` must contain the same encryption keys as an existing server deployment; the script refuses to replace different server keys.

For explicit HTTP-only diagnostics:

```bash
bash backend/scripts/deploy.sh YOUR_ELASTIC_IP /path/to/ec2.pem ec2-user --http
```

Open `http://YOUR_ELASTIC_IP` in that mode. Image download and Telegram still work, but native browser file sharing is unavailable on public HTTP; use Download image and attach the file in WhatsApp. Use the default HTTPS mode for normal administration and phone sharing.

### Prebuilt images: recommended for 1 GiB servers

Build on a workstation or CI machine with Docker Buildx and registry push access:

```bash
docker login ghcr.io
bash backend/scripts/build-images.sh ghcr.io/YOUR_ACCOUNT 1.0.1
node backend/scripts/configure.mjs --origin https://YOUR_ELASTIC_IP
```

Add the printed `API_IMAGE` and `WEB_IMAGE` values to `.env`. Rebuild the frontend image for this Elastic-IP HTTPS configuration; older prebuilt images with Caddy 2.10.2 do not include it. The script publishes `linux/amd64` images. These image names are your own registry artifacts; no prepublished project images are assumed. For a private registry, log the EC2 Docker daemon into that registry before deploying (`sudo docker login ...` over SSH).

```bash
bash backend/scripts/deploy.sh YOUR_ELASTIC_IP /path/to/ec2.pem ec2-user --prebuilt
```

This runs `docker compose pull` and `docker compose up -d --no-build`; the EC2 host does no compilation. Use immutable release tags or image digests in `.env`. Keep your source checkout and images at the same release, especially the workflows and migrations.

### Manual installation on the server

Copy this directory to the server, install Docker Compose v2, and configure once (Node is required for this configuration command):

```bash
node backend/scripts/configure.mjs --origin https://YOUR_ELASTIC_IP
docker compose up -d --build
docker compose ps
```

The normal source-build start command is exactly `docker compose up -d --build`. The backend image build installs the public-domain WEB corpus, installs locked dependencies, and compiles TypeScript. An already installed, structurally validated corpus is reused; otherwise it is downloaded. Scripture installation has a separate cached Docker layer so UI/service source changes do not force another download. The frontend image builds Vite assets and serves them from Caddy. Backend startup applies migrations before accepting traffic. n8n imports and publishes the supplied workflows automatically on first start. Initial image builds require outbound Internet on the build machine.

For a 1 GiB server, provision swap before starting. For example, on a new Amazon Linux instance without existing swap:

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Check `swapon --show` first; do not recreate an existing swapfile. Swap consumes EBS space and I/O. It helps absorb peaks but is not a measured guarantee that every 1 GiB instance can run this stack. Do source builds on a larger machine when memory is limited.

## First sign-in and everyday use

1. Open `APP_ORIGIN` and sign in with the generated administrator password.
2. In **Settings → OpenRouter**, save the API key, model ID and its API. Test the connection. The default uses the documented Images API and `bytedance-seed/seedream-4.5`; select an available model in your account. The connection test checks key validity and image capability without buying an image. For a credential-free local check, select **Always use local artwork**.
3. In **Settings → Telegram**, save the bot token and chat ID. Start the bot in Telegram, or add it to your destination group with posting rights. Save, then use **Send test image**. Test images are private and use local artwork.
4. In **Schedule**, choose timezone, local time, active weekdays and pause/resume. The default is 07:00 Africa/Kigali every day. Schedule changes apply within the next n8n minute tick without workflow edits.
5. In **Create**, use **Look up scripture** for an exact WEB verse, or **Summarize a passage** for a whole passage, several verses or your own reading notes. Paste English or French (20–30,000 characters), optionally add a passage reference/title, choose the same language or English/Français, and click **Summarize passage**. n8n produces a fresh paraphrase of **exactly two short sentences**, at most 60 words/400 characters. Review it before choosing **Preview layout** or **Generate my card**. The private review screen identifies it as **Passage summary** or **Résumé du passage**. The exported image shows the summary and reference without that label. Editing the source, reference or language requires a new summary. Use **Set a verse for a date** to resolve, review and confirm an exact-verse override.
6. Completed cards offer WhatsApp sharing, downloading, Telegram delivery, publication approval, and **Make today’s card**. A one-off generation never replaces the daily date binding unless you explicitly choose that last action.

All six Settings sections have a private real-verse layout preview and a section reset. Resets update the form; **Save settings** applies the change. Resets preserve stored provider credentials; replace a credential in its input or use **Remove saved credential** in its section. Credential inputs are blank replacement fields; only a configured boolean is returned to the browser. Previews never publish or send to Telegram and expire after one day. The explicit Telegram test is a separate card type and intentionally sends to your configured destination.

Use **Dark / Light** in the header or sign-in screen to change the app theme. It follows your device preference until you choose a mode, then remembers that choice in this browser. This changes the interface; exported card colors are controlled separately in Appearance.

In **Create → Card finish** or **Settings → Appearance**, choose matching ornaments, sunburst and woven corners, botanical flourishes, classic fine linework, or a simple finish. **Match the artwork** chooses an ornament for the art preset. Appearance also controls the accent color. Frames, panel borders and decorative dividers are composed locally around the exact scripture, with reserved space so they cannot cover it. Existing exported images keep their original design; preview or generate a new card to use a different finish.

**Text panel size** defaults to **Compact**: the centered panel occupies at most 80% of the image width and 50% of its height, leaving most of the artwork visible. Text is measured and shrunk only to your readable minimum, never cropped or shortened. Choose **Roomy** for a longer passage, or select **Roomier text panel** when retrying a layout that cannot fit. Top/middle/bottom placement remains configurable. App cards are also centered within their column and limited to 520 px wide, with artwork constrained to the viewport height.

Passage summaries use the same saved OpenRouter key with a separate **Settings → OpenRouter → Summary text model**, default `openai/gpt-4.1-mini`. Image-only models cannot summarize text. The text model must support structured JSON outputs. Text usage is charged separately from image generation, including when local backgrounds are enabled. Older drafts outside the two-sentence limit must be summarized again before creating a new image. A layout preview makes no new text/image AI call: it uses the summary you already reviewed and local artwork. Failed summaries can be retried explicitly, including after a provider timeout or restart. Its result updates automatically. Refreshing Create or returning from Settings restores the last summary draft in the same browser tab. Only the draft ID is kept in session storage; the source is retrieved through an authenticated draft endpoint.

The summary system prompt lives in `backend/src/summary.ts`; the artwork system prompt lives in `backend/src/providers.ts`. The former requests faithful new wording and a passage-specific art direction, with no invented quotation or reference. The latter asks for two or three motifs supported by the reading, evocative light, refined gold/organic edge details and clear space behind the words. For example, renewal can inspire unfolding leaves and dawn, while peace can inspire still water. Responses are validated for language, sentence/length limits and verbatim copying. No background image is asked to draw the text: Sharp renders the approved summary and reference itself (or exact verse, reference and translation for scripture cards). Direct daily and looked-up scripture stays exact. [OpenRouter structured-output contract](https://openrouter.ai/docs/guides/features/structured-outputs).

Disabled controls use a normal unavailable cursor; only an active request shows a small inline progress indicator. Create explains that verse review enables generation. Browser requests and image-file preparation time out after 20 seconds (50 seconds for the provider connection test), release pending controls and show a retry message. If image preparation fails, retry sharing or download the saved file; a loading cursor does not imply that generation has started. Queued generation is processed separately by n8n and can take longer than these browser requests.

Gallery defaults affect **new** cards. Existing cards retain their own publication state. **Approve & publish** makes one ready card publicly reachable through its card link; **Make private** revokes that access. Settings and generation actions always require administrator authentication. The gallery itself remains an administrator screen; public recipients can view only explicitly public card links.

### WhatsApp image sharing

The app fetches each finished JPEG with the current session, creates a `File`, and prepares it before enabling the share button. On a capable HTTPS phone browser, the button calls `navigator.share({files:[file]})` directly within the user gesture, after testing `navigator.canShare({files:[file]})`. Choose **WhatsApp**, a person/group, and confirm the send. A website cannot force WhatsApp as the native target or choose your recipient. WhatsApp must be installed and available in that device's share sheet.

On browsers without file sharing, the prominent button downloads the JPEG and tells you to attach it to your chosen WhatsApp chat. **Download image** is always available. Public cards additionally offer **Share link via WhatsApp**, clearly separate from image sharing. Private cards have no public-link action and no public image URL; their file is shared only through your deliberate native action or download. File sharing does not publish a card or upload it to an intermediary. If an embedded browser blocks sharing, open the app in the system browser. WhatsApp Status uses the vertical 1080 × 1920 format; choose WhatsApp/My Status in the phone UI when supported.

## How generation and scheduling work

Only Caddy exposes public ports in EC2 mode. The API, PostgreSQL and n8n communicate on an internal network. The API calls OpenRouter/Telegram through a bridge network; n8n also joins that bridge so Docker can publish its editor to host loopback. PostgreSQL stays on the internal network only. PostgreSQL uses separate `verse_cards`/`app` and `n8n`/`n8n` databases and credentials, with cross-database public access revoked. No Redis, RDS, S3, load balancer or external hosting is required.

The dispatcher workflow performs this sequence:

```text
Every minute → read saved schedule + reserve due dates + claim one job
  → summary? → OpenRouter text model → private review draft → release worker
  → generation? → OpenRouter/local background → Sharp composition/compression
  → delivery? → upload the saved JPEG
```

n8n owns the timer and step sequencing. The internal service supplies transactional primitives, provider adapters, composition and storage; it has no timer or background generation loop. A second workflow checks service health every 15 minutes. Both JSON exports are in `backend/workflows/`. The dispatcher also has a manual trigger for diagnostics.

`daily_cards.local_date` is a PostgreSQL primary key. Schedule evaluation, daily selection, date reservation, manual promotion and worker claiming use database transactions and an advisory lock. A durable cursor catches up missed scheduled dates after downtime (up to 31 dates per tick, continuing on later ticks). The first tick begins with its current local date, not historical dates before installation. Pausing skips scheduling while paused; saving changed schedule settings starts the new rule from today. An override replaces selection for its date; inactive weekdays still do not generate. An already reserved date cannot be changed through an override. Use explicit promotion for today's finished replacement. Time is compared in the configured IANA zone, including DST; a skipped wall-clock minute runs at the first later minute and a repeated minute still has one date reservation.

Themes rotate deterministically across the enabled six themes. Automatic selection excludes passages used in daily cards within the configured calendar-day repeat window, including reserved/failed cards, so a failure cannot cause a different daily verse on the next tick. A strict exhausted window pauses that selection with an actionable Settings error. One-off cards do not consume the daily repeat window.

A database worker lease and compare-and-set stage transitions prevent simultaneous summaries, generations and deliveries even if triggers duplicate. Manual submissions and summaries have unique request IDs. n8n production concurrency is also one. The queue is processed one job per tick; tasks may wait up to a minute before starting and several minutes behind other jobs. The frontend polls status and updates automatically. A summary job stops at a private `review` draft; it creates no image, daily date reservation or Telegram delivery. Card creation reads the saved reviewed summary and its art direction server-side, preserving the exact reviewed result. Private source notes and art briefs are excluded from card/public responses. Review/failed summary drafts and their source notes are pruned after one day; finished gallery cards keep only their approved text and art direction.

The model is asked only for text-free artwork inspired by the passage, with a quiet space for the selected placement. Sharp renders escaped, exact UTF-8 text using bundled DejaVu fonts and Pango's measured word/character wrapping. Line breaks, punctuation and accents are preserved. Font sizes shrink only to the configured minimum, never below 28 px. The compositor validates font glyph coverage and contrast; unsupported characters or text that cannot fit produce a private failed state. Pick a different retry layout or current Appearance settings. Saved backgrounds are reused. Retry uses current provider settings, so fixing a model or fallback setting is effective immediately.

JPEG encoding tries decreasing quality while retaining the selected output dimensions. A result over **100,000 bytes** is rejected, never published or delivered. Difficult images may need a smaller format or simpler art. Original provider payloads are normalized and discarded; saved backgrounds also follow the size limit. Text and image are saved before Telegram runs. Long captions retain the reference and a note that the full passage is on the image, staying within Telegram's 1,024 UTF-16-unit caption limit.

Generation and delivery have separate states. A failed Telegram send leaves the ready card intact; retry uploads that saved JPEG and makes no OpenRouter request. A delivery interrupted by a timeout or restart is marked uncertain: check the chat before confirming a retry, since Telegram provides no idempotency key for `sendPhoto`. An interrupted generation is marked failed rather than automatically risking another billed request. Restarting n8n alone leaves the lease to expire; retry is then explicit. Normal completed daily cards remain bound to their date across restarts.

## Private administration and credentials

The app uses a scrypt-hashed deployment password, opaque hashed database sessions, HttpOnly/SameSite cookies, login throttling, exact-Origin checks and a required custom header for browser writes. HTTPS sets the Secure cookie flag. OpenRouter keys and Telegram tokens are AES-256-GCM encrypted in PostgreSQL under `APP_ENCRYPTION_KEY`, never included in card/settings responses, and never handed to n8n. Raw provider errors and requests are not logged. Internal endpoints require a separate high-entropy token and are blocked by the proxy. n8n workflow definitions use an environment expression for that internal token; execution payload retention is disabled.

Deployment secrets belong in `.env`, with mode 0600. The configuration script generates independent database passwords, an app encryption key, an n8n encryption key and an internal token. Use the generated hexadecimal database passwords; if setting your own, URI-encode `APP_DB_PASSWORD` for `DATABASE_URL` or restrict it to URL-safe characters. Do not paste deployment secrets into Settings. Do not lose or casually rotate encryption keys: existing encrypted credentials need their original keys.

The n8n editor binds only to EC2 loopback. Use an SSH tunnel:

```bash
ssh -i /path/to/ec2.pem -L 5678:127.0.0.1:5678 ec2-user@YOUR_ELASTIC_IP
# Open http://localhost:5678 and create the n8n owner account on first access.
```

n8n's owner authentication is additional to the tunnel. Its cookie is configured for this HTTP loopback tunnel; never expose the editor port publicly. Complete owner setup before sharing shell/tunnel access with anyone. Changes to supplied workflow files are imported by content hash at restart; unchanged files do not overwrite editor edits. To apply a workflow update, deploy the source and recreate n8n. OpenRouter's and Telegram's own retention policies still apply to data intentionally sent to them.

To reset the application password locally or on the server (Compose uses the saved mode):

```bash
node backend/scripts/reset-password.mjs
docker compose up -d --force-recreate api
docker compose exec -T postgres psql -U postgres -d verse_cards -c 'DELETE FROM sessions;'
```

## Backups and restore

Run from the deployment directory with Docker access (`sudo bash ...` if necessary):

```bash
bash backend/scripts/backup.sh /path/to/backup-2026-11-30
```

Backup briefly stops API, n8n and proxy, takes consistent custom-format dumps of **both** databases, copies image files, n8n state/import markers, TLS state, workflow/bootstrap files, Compose and `.env` including **both encryption keys**. A completion marker and checksums identify a complete backup. The script restarts services on exit. The archive directory contains credentials: encrypt it (for example with GPG/age) and copy it off the instance to storage you control. A backup kept only on the same EC2 disk is insufficient. Also retain the release source/image tags corresponding to that backup.

Test restoration on a separate instance before relying on the backup. Install Docker and copy the matching release plus the decrypted backup directory there:

```bash
bash backend/scripts/restore.sh /path/to/backup-2026-11-30 --replace-data
```

This is deliberately destructive to the target deployment: it verifies checksums, stops writers, restores the original `.env`/Compose/workflows, replaces the two databases, restores role passwords, replaces images/n8n/TLS state, and starts the stack without building. The restore assumes the deployment's standard role names `app` and `n8n`; `roles.sql` is also retained for manual disaster recovery. On a fresh host, pull the exact prebuilt images first or build the matching release. Confirm sign-in, a private image, queue state, Settings and a Telegram retry afterward. Never combine a database backup with a newly generated encryption key. Do not use `docker compose down -v` on a live deployment; it deletes all persistent volumes.

## Resource use, costs and verification

Default memory limits are API 256 MiB, n8n 768 MiB, PostgreSQL 160 MiB and Caddy 48 MiB (**1,232 MiB combined limits, not measured usage or reserved RAM**). The pinned n8n release was observed repeatedly crashing with a 240 MiB JavaScript heap; it now uses a 512 MiB heap. `N8N_HEAP_MB` and `N8N_MEMORY_LIMIT` are server-only overrides. These workflows exclude Code nodes and use external runner mode so unused JavaScript/Python runner children are not launched. No runner container is needed for the supplied Schedule/HTTP/If workflows. PostgreSQL buffers and connection counts are reduced, Sharp uses one thread with a 16 MiB cache, Node heaps are capped, and n8n execution payload saving is disabled. Pruning also limits any retained execution metadata to 24 hours/100 entries. Images, metadata, encryption keys and n8n state use persistent volumes/configuration. Cap Docker logs at 2 × 5 MB per service. Monitor disk and remove old backups deliberately; the gallery is not automatically deleted.

**Measured locally, 2026-11-30:** a single Linux x64 Node 20.20.2/Sharp 0.35.5 process composing six compact decorated local cards (all three presets, square and vertical, Isaiah 40:31) peaked at **204.6 MiB RSS**, finishing at 200.6 MiB. Output files ranged from **80,868 to 96,602 bytes**. This measures the compositor process only, not the complete Docker stack, EC2, full-corpus API, PostgreSQL, Caddy or n8n. It is not a claim that the full application consumes 204.6 MiB.

Measure your actual server at idle and during an OpenRouter generation and Telegram upload:

```bash
bash backend/scripts/measure-memory.sh 60 > memory.csv
free -m
docker compose ps
```

**Measured full local stack after the decorated preview and browser checks:** Docker reported API 108.1 MiB, n8n 364.5 MiB, PostgreSQL 36.39 MiB and Caddy 20.56 MiB, approximately **529.6 MiB combined** after two live passage summaries and a decorated preview. This is a warm snapshot after requests, not a peak, and excludes the Docker daemon, host OS, filesystem cache, temporary browser QA tool and other applications. Live AI background-generation peak memory and EC2 peak memory remain unmeasured. A 1 GiB host needs careful monitoring and swap; the sum of container limits is higher than its physical memory.

To repeat the isolated rendering measurement: `cd backend && npm ci && npm run build && node scripts/benchmark.mjs`.

**Checks completed here:** a local Docker deployment starts all four containers healthy; the React app, session endpoint and n8n editor/readiness return HTTP 200 through their published host ports. The real n8n dispatcher processed a private decorated local-art preview through PostgreSQL, Sharp and persistent image storage: the JPEG was 59,294 bytes, anonymous image/public-card access returned 404, and Telegram was not triggered. Temporary Chromium browser QA checked desktop and phone layouts (390 × 844, 360 × 740, 375 × 667), dark-mode persistence/sign-in, selected-control contrast, enabled/disabled cursors, recovery from image preparation failure, verse review, new appearance controls and masked credentials, with no JavaScript errors. Today scales tall artwork to keep its image and share button visible together on those phone sizes. Temporary preview/session records are removed afterward. Existing cards and encrypted credential fingerprints were preserved across the update. No n8n OOM restarts were observed after the heap/network changes. Caddy validated its local configuration. Both independent TypeScript projects compile; the Vite production bundle builds; 15 backend, four deployment and four frontend tests pass. Real Sharp JPEG rendering/compression is exercised; database migrations and durable queue/date behavior are tested with PGlite (PostgreSQL WASM); provider APIs are tested using mocked responses. Tests cover encryption/tamper rejection, DST, overrides, downtime, strict selection, single-worker claiming, private previews, ornaments, image-size limits, caption limits, saved-photo delivery retries, HTTP security boundaries, browser-request timeouts, theme initialization, English/French summary contracts, sentence/copy validation, summary review/privacy, draft recovery and server-side use of the reviewed text. Deployment tests use temporary configuration files and mock SSH/SCP/package-manager commands to check Elastic-IP HTTPS defaults, HTTP/prebuilt options, encryption-key preservation, excluding the SSH key from uploads, Amazon Linux dnf/yum branches, and persistent local startup. These mocks do not establish a live AWS connection or install Docker.

**Latest layout checks:** a real n8n compact preview produced a private 53,784-byte JPEG. Desktop and phone browser checks verified the 520 px display limit, centering, visible mobile sharing, compact/roomy controls and no JavaScript errors. Geometry tests constrain compact panels to 40% of the canvas area with all measured text inside; square/vertical French examples were 92,391 and 96,075 bytes. No AI generation or Telegram delivery was triggered by these layout checks.

**Latest summary checks:** a live GPT-4.1 Mini call through n8n returned exactly two French sentences. The resulting compositor check produced an 81,920-byte JPEG showing the summary and reference without a summary label; no Telegram delivery was requested. English/French sentence-count enforcement, rejection of older three-sentence drafts and reference-only summary images are covered by tests. Earlier browser checks also verified bilingual input, private previews and draft recovery. The saved key and existing cards were retained.

**Checks not performed here:** AWS deployment, successful public Elastic-IP HTTPS issuance/renewal, new live AI background generation, real Telegram delivery, native phone share-sheet/WhatsApp sends and backup/restore on Docker. No EC2 SSH details were supplied. PostgreSQL 16 works in the verified local workflow, while n8n logs a compatibility warning; no PostgreSQL major-version upgrade was attempted against existing data.

After deployment, verify health in `docker compose ps`, sign in, enable local artwork, create square/vertical cards, confirm each download is ≤100,000 bytes, and share a real image from an HTTPS phone. Run a Telegram test, then a paid OpenRouter generation after saving your key. Inspect the n8n dispatcher, verify a scheduled override, restart the containers, and verify that today's date still maps to one card. Test a delivery failure and retry without a new generation. Test a backup restore on a separate host.

AWS eligibility depends on your account creation date, region, selected instance, plan and current allowances. New accounts on/after July 15, 2025 use the credit-based Free Tier (up to $200 credits, free plan up to six months or until exhausted). The older 750-hour micro-instance offer had separate 12-month eligibility rules and is not a perpetual allowance. Check the EC2 Console's eligibility badge and billing dashboard; instance hours, EBS, snapshots, public IPv4, bandwidth and burst CPU credits can have separate charges. Select Standard CPU credits if you want to avoid Unlimited surplus-credit billing. This application does not guarantee a zero AWS bill. [AWS EC2 Free Tier rules](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html).

OpenRouter generation charges are separate from AWS and depend on the selected image model/provider. A subscription to another AI product is not an OpenRouter API credit balance. Local background rendering needs no OpenRouter image call; passage summaries still use the text model and have their own token charges. Connection checks do not buy images. Retrying a generation whose response was lost may incur a new charge, while retrying saved-photo delivery does not. Check the selected model's current price in OpenRouter before enabling daily generation.

## Development and sources

```bash
cd backend
npm ci
npm run build
npm test
# DATABASE_URL and deployment variables must be set to run the actual API:
npm run dev

# In a separate terminal:
cd frontend
npm ci
node tests/client.test.mjs
npm run dev
```

The frontend dev proxy forwards `/api` and `/media` to port 3000. Use `APP_ORIGIN=http://localhost:5173` for browser writes in development. A local PostgreSQL 16 instance is required for the API; PGlite is only a dev/test dependency. Run `cd backend && npm run scripture:fetch` to install the full offline corpus locally; development otherwise has the 36 curated passages. Use `npm run scripture:fetch -- --refresh` for an explicit new download. Book references use full English names, a chapter and verse, with optional ranges within one chapter (e.g. `Psalm 23:1`, `John 3:16–17`). Unknown/missing references produce an error rather than invented scripture.

The curated list is in `backend/assets/curated.json`: six passages per theme, selected from the public-domain **World English Bible**. Production uses the installed corpus text for those references. The full 66-book JSON mirror comes from [thiagobodruk/bible's WEB data](https://github.com/thiagobodruk/bible/blob/master/json/en_web.json); the build records source URL, download timestamp and SHA-256 in `assets/web.provenance.json`. The translation's primary publisher explicitly permits redistribution; the WEB name is a trademark for faithful text. User-modified text is labeled separately. [Primary publisher and permissions](https://ebible.org/bible/details.php?id=eng-web). No copyrighted proprietary Bible translation is bundled.

DejaVu font licensing is included in `backend/assets/fonts/LICENSE.txt` and `frontend/public/font-license.txt`. Local SVG artwork is authored for this project. Provider implementations follow the [OpenRouter image API](https://openrouter.ai/docs/guides/overview/multimodal/image-generation), [Telegram sendPhoto API](https://core.telegram.org/bots/api#sendphoto), [Web Share capability detection](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/canShare), and [n8n CLI workflow publication](https://docs.n8n.io/hosting/cli-commands/). Image generation and native file sharing are tested against mocks/capability detection here; use the live deployment checks above to validate your selected devices and providers.
