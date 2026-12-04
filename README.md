# Daily Word

A self-hosted Bible card application that turns scripture and reading notes into illustrated cards. Create in English or French, share the finished image on WhatsApp, and receive a daily card on Telegram.

## Features

- Daily generation with an editable schedule, rotating themes, repeat protection, and dated verse overrides.
- Exact scripture lookup in English (World English Bible) and French (Louis Segond 1910), including verse ranges.
- AI summaries of passages or reading notes in two short sentences, reviewed before generation.
- A random, coordinated color palette each day, with no repeat on consecutive days.
- Three art presets, decorative finishes, square and vertical formats, and local background fallbacks.
- Finished JPEGs limited to **100 KB (100,000 bytes)**.
- Image sharing through the native share sheet, downloads, and Telegram delivery with separate retries.
- Create cards by messaging your Telegram bot in English or French.
- A private gallery, optional public cards, authenticated Settings, and dark mode.

## Quick start

Install Docker with a recent Compose plugin and Node.js 20.20+ or 22. Run from the project root:

```bash
bash backend/scripts/start-local.sh
```

On first run, the script creates `.env` and prints the administrator password. Save that password and keep `.env` private. Existing settings, passwords, encryption keys, and stored images are preserved on subsequent starts.

| Service | Local address |
| --- | --- |
| Application | [http://localhost:5173](http://localhost:5173) |
| n8n editor | [http://localhost:5678](http://localhost:5678) |

The API and PostgreSQL are internal to Docker. Create an n8n owner account on its first visit; it is separate from the application administrator account. Workflows are imported automatically.

Once configured, start or update the application with:

```bash
docker compose up -d --build
```

Use `bash backend/scripts/start-local.sh --no-build` for already-built images, or add `--port 8090` to choose another local app port. Stop a separate Vite development server before using port 5173 for Docker.

## Configuration

Sign in and open **Settings**:

- **Schedule:** timezone, time, active days, and pause/resume. The default is 07:00 Africa/Kigali.
- **Scripture:** Daily card language defaults to French (Louis Segond 1910). Choose English (World English Bible) in Settings → Scripture and save to apply it to the next automatic selection. Dated overrides use the translation you confirmed.
- **Appearance:** daily or custom colors, artwork, decoration, dimensions, fonts, and text placement.
- **OpenRouter:** API key, image model, summary model, connection test, and local fallback behavior.
- **Telegram:** bot token, destination chat ID, caption, automatic delivery, and test image.
- **Gallery:** privacy and publication approval.

Provider credentials are encrypted on the server and masked in Settings. Database passwords and encryption keys belong in `.env`. Preview changes privately before generating a card; previews use local artwork and never send to Telegram.

AI artwork and passage summaries require OpenRouter credits. Local backgrounds avoid image-generation charges; summaries still use the configured text model.

## Usage

**Today** displays the daily card with its sharing actions. **Create** lets you look up scripture, summarize a passage, or reserve a verse for a date. Review the text before generating. One-off cards preserve the daily schedule unless you explicitly choose **Make today’s card**. **Gallery** contains your saved cards.

French references such as `Jean 3:16`, `Psaume 23:1`, `Ésaïe 40:31`, and `1 Corinthiens 13:4–7` resolve directly to French scripture. For book names shared by both languages, such as Job or Daniel, choose **Français** in the language control.

On a supported phone, **Share to WhatsApp** opens the native share sheet with the actual image file. Choose WhatsApp, a recipient, and confirm the send. Public deployments require HTTPS for this feature. Other browsers download the image for you to attach in WhatsApp. Public cards also offer a separate link-sharing action.

Telegram sends the saved image. If delivery fails, **Retry Telegram** sends that same file without another generation charge.

## Create through Telegram

Open the private chat where your bot delivers cards and send it a reference. The app recognizes the private chat ID already saved in **Settings → Telegram**. If daily cards go to a group or channel, save **Your Telegram user ID** once, then message the bot privately.

```text
John 3:16
Jean 3:16
/fr Daniel 1:1
/en Psaume 23:1
/resume Jean 15:1–17
```

The bot looks up the complete passage and uses the configured AI text model to write two short sentences in English or French. You can send a verse, a whole chapter (`Jean 3`), or a range within one book (`John 3:16–4:10`), up to 30,000 characters of scripture per request. The reference appears beneath or above the summary according to your layout. Pasted reading notes use the same format. The bot replies with the saved image, and the card appears privately in Gallery. Daily scheduling and publication settings are preserved.

Use `/help` or `/aide` for instructions, `/status CARD_ID` for progress, and `/retry CARD_ID` to retry a failed image delivery without another generation. An uncertain send requires `/retry CARD_ID confirm` after checking your chat. Layout changes and generation retries remain available in the app.

Requests are checked about once a minute and wait while another task is running. Use a separate bot for each running installation. Telegram creation uses the saved OpenRouter settings and has the same AI usage charges as creation in the app.

## Deployment

Deploy to an existing Amazon Linux EC2 instance using its Elastic IP, SSH key, and username:

```bash
bash backend/scripts/deploy.sh YOUR_ELASTIC_IP /path/to/ec2.pem ec2-user
```

No domain is required. The deployment uses HTTPS on the Elastic IP and exposes only the reverse proxy publicly.

See the [deployment guide](backend/DEPLOYMENT.md) for prebuilt images, server requirements, environment configuration, backups, restoration, and resource use.

For a small instance, add `--local-build` to build on your computer and upload the finished images over SSH. This requires local Docker and avoids compiling on EC2 or publishing to an image registry.

## Project structure

```text
frontend/       React, TypeScript, Vite, and Caddy
backend/        Node.js, TypeScript, Sharp, migrations, n8n workflows, and scripts
compose.yaml    Production services and persistent volumes
compose.local.yaml  Localhost port and origin overrides
```

The frontend and backend are independent projects with their own `package.json`, lockfile, and Dockerfile. n8n handles scheduling and orchestration; PostgreSQL stores application and workflow data in separate databases. Images live on a persistent Docker volume.

## Development

Install scripture data and run backend checks:

```bash
cd backend
npm ci
npm run scripture:fetch
npm test
```

Build and check the frontend independently:

```bash
cd frontend
npm ci
npm run build
node tests/client.test.mjs
```

Each project provides `npm run dev`. The backend requires PostgreSQL 16 and its environment variables; the frontend development proxy expects the API on port 3000. Use `APP_ORIGIN=http://localhost:5173` for browser requests in development.

## Scripture and fonts

Both bundled translations are public domain: [World English Bible](https://ebible.org/bible/details.php?id=eng-web) and [Louis Segond 1910](https://www.ebible.org/Scriptures/details.php?id=fraLSG). Scripture is downloaded during setup/build and works offline afterward. Source URLs and checksums are recorded alongside the installed data.

DejaVu fonts include their license in [backend/assets/fonts/LICENSE.txt](backend/assets/fonts/LICENSE.txt). Local fallback illustrations are included with the project.
