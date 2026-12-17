# 📂 DropVault Self-Hosted

> *"No Cloudflare account. No Workers limits. Just one command on your own Linux VPS."*

**DropVault Self-Hosted** brings **100% of [DropVault](https://github.com/gambap/DropVault)'s features** to any Linux VPS (Ubuntu, Debian, Rocky, Alma, Fedora, or Docker) with zero Cloudflare dependencies.

Instead of Cloudflare D1, R2, and KV, it runs directly on **Node.js 22** using:
- **SQLite** (built-in `node:sqlite` in WAL mode — zero native compilation!) for metadata, sessions, shares, pastes, and config
- **Local Filesystem Streaming Store** for files and chunked multipart uploads (no 100 MB Worker body limit, supports files up to 50 GiB!)
- **Automatic HTTPS via Caddy** (Let's Encrypt for your domain, or zero-DNS `<ip>.sslip.io`)
- **Built-in Hourly Scheduler** for expired temp files, stale upload cleanup, and scheduled GitHub HTML tool sync

---

## ⚡ One-Liner VPS Installation (Up in ~60 Seconds)

Run this on any fresh Linux VPS:

```bash
curl -fsSL https://raw.githubusercontent.com/gambap/dropvault-selfhosted/main/install.sh | bash
```

It launches a quick 2-question wizard (Native systemd vs Docker, and Custom Domain vs Instant `sslip.io` HTTPS vs Plain HTTP).

### Non-Interactive One-Liners

**1. With your own domain (automatic Let's Encrypt HTTPS via Caddy):**
```bash
curl -fsSL https://raw.githubusercontent.com/gambap/dropvault-selfhosted/main/install.sh | bash -s -- --domain vault.example.com -y
```

**2. No domain? Instant trusted HTTPS using your VPS IP (`sslip.io` + Let's Encrypt):**
```bash
curl -fsSL https://raw.githubusercontent.com/gambap/dropvault-selfhosted/main/install.sh | bash -s -- --auto-sslip -y
```

**3. Plain HTTP on port 3000 (behind your own Nginx / Traefik / Cloudflare Tunnel / Tailscale):**
```bash
curl -fsSL https://raw.githubusercontent.com/gambap/dropvault-selfhosted/main/install.sh | bash -s -- --no-tls --port 3000 -y
```

**4. Docker Compose mode + automatic Caddy HTTPS:**
```bash
curl -fsSL https://raw.githubusercontent.com/gambap/dropvault-selfhosted/main/install.sh | bash -s -- --docker --domain vault.example.com -y
```

---

## ✨ Full Feature Parity

Every single feature from the Cloudflare Workers edition works out of the box:

- 🎭 **IIS Default Page Decoy** — Visitors on `/` see a convincing default IIS Windows Server page with a server-validated hidden click unlock sequence and rate limiting.
- 🔒 **Zero-Knowledge Client-Side Encryption** — Files are encrypted in your browser (`cbc-hmac-v1` chunked streaming / `AES-CBC`) before touching the server, plus a Service Worker streaming decryptor (`dv-sw.js`).
- 🛠️ **Offline Decryption Kit** — Bundles encrypted payloads with a native PowerShell decryption script for locked-down Windows targets.
- 🧩 **Browser-Only HTML Tools + Private GitHub Sync** — Host standalone `.html` tools and sync directly from a private GitHub repository via Fine-Grained PAT, HMAC-SHA256 push webhook, and hourly cron fallback, mirroring your repo's exact folder hierarchy.
- 📥 **CLI Upload Placements** — Reserve upload slots and copy-paste PowerShell, CMD, or `curl` single-shot & chunked upload scripts with live dashboard progress.
- 🌐 **Direct URL Import & GitHub Releases** — Stream remote URLs or GitHub Release assets directly to your VPS disk with SSE live progress and SSRF protections.
- 💣 **Temp & One-Time Burn Links** — Expiring files and burn-after-reading links that permanently delete themselves after download completes.
- 🕸️ **HTML Smuggling Packager & Templates** — Build self-contained encrypted HTML drop packages from vault files or fresh uploads and save reusable HTML templates.
- 📋 **Pastebin, Folders, Password ZIPs & Inline Viewers** — Quick snippet storage, nested folders, global search, password-protected single/multi-file ZIP generation, inline PDF/HTML viewer, custom URL paths, redirect URLs, active session management, and One-Time Links (`/otl/:token`).
- 💾 **Real VPS Disk Meter** — The sidebar storage gauge automatically reflects your actual VPS disk capacity (or your custom `STORAGE_QUOTA_BYTES` limit).

---

## 🛠️ Management CLI

The installer adds a `dropvault` command to `/usr/local/bin/dropvault`:

```bash
dropvault status               # Service health & status
dropvault logs                 # Tail live logs
dropvault restart              # Restart DropVault
dropvault update               # Pull latest code, rebuild & restart (keeps all data)
dropvault backup [out.tar.gz]  # Archive SQLite databases + stored files
dropvault uninstall            # Cleanly remove DropVault (prompts before deleting data)
```

---

## 🐳 Manual Docker Compose

```bash
git clone https://github.com/gambap/dropvault-selfhosted.git
cd dropvault-selfhosted
cp .env.example .env

# Standalone HTTP on port 3000:
docker compose up -d --build

# Or with built-in Caddy HTTPS:
DOMAIN=vault.example.com docker compose -f docker-compose.caddy.yml up -d --build
```

---

## 💻 Manual Local / Dev Run

Requires **Node.js >= 22.13**.

```bash
git clone https://github.com/gambap/dropvault-selfhosted.git
cd dropvault-selfhosted
npm install
npm run build
npm start
```

Server starts at `http://localhost:3000` with data stored in `./data`.

---

## ⚙️ Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Listen address (`127.0.0.1` when fronted by Caddy) |
| `PORT` | `3000` | Listen port |
| `DATA_DIR` | `./data` | Directory storing `dropvault.db`, `kv.db`, and `storage/` |
| `PUBLIC_DIR` | `./public` | Static frontend assets directory |
| `TRUST_PROXY` | `true` | Trust `X-Forwarded-For` / `X-Forwarded-Proto` from reverse proxies |
| `DECOY_UNLOCK_DIGEST` | *(default)* | Optional custom PBKDF2-SHA256 hex digest for the IIS decoy unlock sequence |
| `STORAGE_QUOTA_BYTES` | *(disk size)* | Override capacity shown in the sidebar storage meter |
| `CRON_INTERVAL_MS` | `3600000` | Interval (ms) for expired file cleanup & scheduled GitHub tool sync |

---

## 📁 Data Layout

Everything persistent lives inside `DATA_DIR` (`/var/lib/dropvault` on VPS installs):

```text
/var/lib/dropvault/
├── dropvault.db          # SQLite database (users, files, folders, shares, pastes, tools, config)
├── kv.db                 # SQLite KV store (sessions, decoy tokens, rate limits, OTLs, sync locks)
└── storage/
    ├── objects/          # Content-addressed local file blobs + metadata
    └── multipart/        # In-flight chunked upload parts (auto-cleaned)
```

---

## 🔐 First-Run Setup & Security

1. Open your DropVault URL — on a fresh install, there is **no decoy gate** blocking initial setup.
2. **Step 1:** Create your master admin username & password.
3. **Step 2:** Click any **3 tiles** on the interactive **IIS Windows Server** mosaic to choose your instance's **unique private unlock pattern** (only its PBKDF2-SHA256 digest is stored).
4. Once setup finishes, the IIS decoy activates immediately for all unauthenticated visitors. You can rotate your decoy pattern anytime in **Settings → IIS Decoy Unlock Pattern**.
5. Always use **HTTPS** (Caddy `--domain` or `--auto-sslip`) in production so browser Web Crypto (`crypto.subtle`), `__Host-` cookies, and streaming Service Worker decryption are active.

---

## ⚖️ Disclaimer

Strictly for **educational and authorized security testing purposes only**.
