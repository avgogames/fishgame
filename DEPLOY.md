# Deploying FishTank

FishTank is one Node.js process that serves the site, the API and live WebSocket
updates, and stores everything (SQLite database + drawings) in one data folder.
It needs:

- **A server that keeps a process running**: a VPS or cloud VM. Shared web hosting can't run it.
- **Node 22+**, or Docker, which brings its own Node.
- **A domain with HTTPS.** Caddy (included) gets certificates automatically. HTTPS is required for embeds on other sites.
- **Persistent disk** for the data folder.

Minimum size: 1 vCPU, 1 GB RAM, 10 GB disk handles a busy classroom-sized tank easily.

---

## Option A: Docker + Caddy (recommended)

On an Ubuntu server with Docker installed:

```bash
# 1. Upload and unpack the release
scp fishtank-0.1.0.tar.gz root@YOUR_SERVER_IP:/opt/
ssh root@YOUR_SERVER_IP
cd /opt && tar xzf fishtank-0.1.0.tar.gz && mv fishtank-0.1.0 fishtank && cd fishtank

# 2. Point your domain's DNS A record at YOUR_SERVER_IP, then:
./deploy/setup.sh          # asks for the domain, generates secrets, builds, starts
```

That's it: open `https://your-domain`. The first visit may take ~30 s while Caddy fetches the certificate.

| Task | Command |
|---|---|
| Logs | `docker compose logs -f app` |
| Status | `docker compose ps` |
| Back up now | `./deploy/backup.sh` → `backups/fishtank-<time>.tar.gz` |
| Daily backups | `crontab -e` → `15 3 * * * cd /opt/fishtank && ./deploy/backup.sh >> backups/backup.log 2>&1` |
| Restore | `./deploy/restore.sh backups/fishtank-<time>.tar.gz` |
| Update to a new release | unpack it over `/opt/fishtank` (keep `.env`), then `./deploy/update.sh` |
| Stop / start | `docker compose down` / `docker compose up -d` |

Data lives in the Docker volume `fishtank_fishtank-data` and survives rebuilds and updates.
Database migrations run automatically on start. `update.sh` backs up first.

## Option B: Node + systemd (no Docker)

```bash
# Node 22 (NodeSource) and Caddy
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs
apt-get install -y caddy        # see https://caddyserver.com/docs/install if not in your apt sources

useradd --system --home /opt/fishtank --shell /usr/sbin/nologin fishtank
cd /opt && tar xzf fishtank-0.1.0.tar.gz && mv fishtank-0.1.0 fishtank && cd fishtank
npm ci --omit=dev
cp .env.example .env && nano .env      # set COOKIE_SECRET (openssl rand -hex 32), ADMIN_TOKEN
chown -R fishtank:fishtank /opt/fishtank && chmod 600 .env

cp deploy/fishtank.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now fishtank
systemctl status fishtank

# HTTPS: edit the domain in deploy/Caddyfile.systemd, then
cp deploy/Caddyfile.systemd /etc/caddy/Caddyfile && systemctl reload caddy
```

Data is stored in `/var/lib/fishtank`. Back up with
`cd /opt/fishtank && sudo -u fishtank DATA_DIR=/var/lib/fishtank npm run backup`, then copy
`/var/lib/fishtank/backups/latest.db` and `/var/lib/fishtank/images/` off the server.

---

## Hostinger

Use a **Hostinger VPS** plan. Hostinger's shared/web/cloud *hosting* plans run PHP sites
and can't keep FishTank's Node process, live WebSocket connections and database running.

1. **Create the VPS.** In hPanel choose an **Ubuntu 24.04** image. If Hostinger offers an Ubuntu
   template with Docker preinstalled, pick it to skip step 3. Note the server's IP address and root password / SSH key.
2. **Point your domain.** In hPanel go to **Domains → DNS / Nameservers** (or your registrar's DNS settings).
   Add an **A record**: name `@` (or a subdomain such as `fish`), value = the VPS IP. Wait until
   `ping your-domain` shows that IP.
3. **Install Docker** (skip if your template has it):
   ```bash
   ssh root@YOUR_VPS_IP
   curl -fsSL https://get.docker.com | sh
   ```
4. **Firewall.** If you've enabled the VPS firewall in hPanel, allow inbound **TCP 80, TCP 443 and UDP 443**,
   plus 22 for SSH. On the server, if `ufw` is active: `ufw allow 80,443/tcp && ufw allow 443/udp`.
5. **Upload and start**: follow Option A above from the `scp` step.
6. Open `https://your-domain`. To embed the tank in your Hostinger website (Website Builder or WordPress),
   click **</> Embed** in the tank, copy the code, and paste it into an **HTML / Embed code** block.

Hostinger VPS plans include snapshots. Take one before big updates, in addition to `./deploy/backup.sh`.

---

## Mac (run it on your own computer)

Unpack the archive, then in Terminal:

```bash
cd fishtank-0.1.0 && ./deploy/install-mac.sh
```

It installs Node 22 with Homebrew if needed, copies the app to
`~/Library/Application Support/FishTank`, and runs it as a background service
(a LaunchAgent) that starts at login and restarts after a crash. No sudo needed.
Your browser opens at http://localhost:3000.

| Command | What it does |
|---|---|
| `./deploy/install-mac.sh --lan` | Also reachable from phones and laptops on your Wi-Fi |
| `./deploy/install-mac.sh --port 8080` | Use another port |
| `./deploy/install-mac.sh status` / `stop` / `start` | Control the service |
| `./deploy/install-mac.sh` again | Update to a newer package (keeps your drawings) |
| `./deploy/install-mac.sh uninstall` | Remove it; asks before deleting drawings |

Logs are in `~/Library/Logs/FishTank/fishtank.log`. A Mac is fine for a home
or demo tank; for a public site use a server (above) for HTTPS and uptime.

## Windows (run it on your own computer)

Works on Windows 10 and 11 and needs no administrator rights. Unpack the archive
(Windows 11 can open `.tar.gz` in File Explorer; on Windows 10 run
`tar -xzf fishtank-0.1.0.tar.gz` in a Command Prompt), or download the ZIP from
GitHub. Then double-click `deploy\install-windows.cmd`, or in a Command Prompt:

```bat
cd fishtank-0.1.0
deploy\install-windows.cmd
```

It installs Node.js LTS with winget if needed, copies the app to
`%LOCALAPPDATA%\FishTank`, and registers a Scheduled Task named "FishTank" that
starts it hidden when you sign in and restarts it after a crash. Your browser
opens at http://localhost:3000.

| Command | What it does |
|---|---|
| `deploy\install-windows.cmd -Lan` | Also reachable from phones and laptops on your network |
| `deploy\install-windows.cmd -Port 8080` | Use another port |
| `deploy\install-windows.cmd status` / `stop` / `start` | Control it |
| `deploy\install-windows.cmd` again | Update to a newer package (keeps your drawings) |
| `deploy\install-windows.cmd uninstall` | Remove it; asks before deleting drawings |

Logs are in `%LOCALAPPDATA%\FishTank\logs`. With `-Lan`, click Allow when
Windows Firewall asks about Node.js.

## Configuration (`.env`)

| Variable | Required | Meaning |
|---|---|---|
| `DOMAIN` | Docker | Domain Caddy serves and gets HTTPS for |
| `COOKIE_SECRET` | **yes** | Signs visitor cookies; the app refuses to start without it in production |
| `ADMIN_TOKEN` | no | Enables admin removal: `curl -X DELETE -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" https://your-domain/api/fish/<id>` |
| `EMBED_ALLOWED_ORIGINS` | no | Sites allowed to embed `/embed` (`*` or space-separated origins) |
| `REPORT_HIDE_THRESHOLD` | no | Reports before an item auto-hides (default 3) |
| `PORT` / `HOST` | no | Listen address (default `0.0.0.0:3000`) |
| `DATA_DIR` | no | Where the database and drawings live |

## Health and troubleshooting

- `GET /api/health` returns `{"ok":true}` when the app and database are fine. Docker uses it for health checks.
- **"COOKIE_SECRET must be set in production"**: fill it in `.env`, then restart.
- **No HTTPS / certificate errors**: DNS isn't pointing at the server yet, or ports 80/443 are blocked.
  See `docker compose logs caddy`.
- **Live updates or feeding not shared between viewers**: the proxy must pass WebSockets on `/ws`.
  Caddy does this by default; if you use nginx, add the `Upgrade`/`Connection` headers.

## Scaling later

One instance comfortably serves many concurrent viewers, because the animation runs in each browser.
To run several instances, move to Postgres, S3 storage and a Redis event bus. See *Scaling roadmap* in README.md.
