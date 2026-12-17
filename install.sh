#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# DropVault Self-Hosted — One-Liner VPS Installer
# https://github.com/gambap/dropvault-selfhosted
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/gambap/dropvault-selfhosted/main/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/gambap/dropvault-selfhosted/main/install.sh | bash -s -- --domain vault.example.com
#   curl -fsSL https://raw.githubusercontent.com/gambap/dropvault-selfhosted/main/install.sh | bash -s -- --auto-sslip
#   curl -fsSL https://raw.githubusercontent.com/gambap/dropvault-selfhosted/main/install.sh | bash -s -- --no-tls --port 3000
#   curl -fsSL https://raw.githubusercontent.com/gambap/dropvault-selfhosted/main/install.sh | bash -s -- --docker --domain vault.example.com
# =============================================================================

REPO_URL="${DROPVAULT_REPO:-https://github.com/gambap/dropvault-selfhosted.git}"
REPO_BRANCH="${DROPVAULT_BRANCH:-main}"
INSTALL_DIR="${DROPVAULT_INSTALL_DIR:-/opt/dropvault}"
DATA_DIR="${DROPVAULT_DATA_DIR:-/var/lib/dropvault}"
CONFIG_DIR="/etc/dropvault"
ENV_FILE="${CONFIG_DIR}/dropvault.env"
SERVICE_USER="dropvault"

MODE=""            # native | docker
TLS_MODE=""        # domain | sslip | none
DOMAIN=""
PORT="3000"
DECOY_DIGEST=""
STORAGE_QUOTA=""
NON_INTERACTIVE="0"
REFRESH_CLI=0

# Colors (disabled if stdout is not a terminal)
if [ -t 1 ]; then
  RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
  BLUE='\033[0;34m'; CYAN='\033[0;36m'; BOLD='\033[1m'; NC='\033[0m'
else
  RED=''; GREEN=''; YELLOW=''; BLUE=''; CYAN=''; BOLD=''; NC=''
fi

info()    { echo -e "${BLUE}[INFO]${NC} $*"; }
ok()      { echo -e "${GREEN}[OK]${NC}   $*"; }
warn()    { echo -e "${YELLOW}[WARN]${NC} $*"; }
err()     { echo -e "${RED}[ERR]${NC}  $*" >&2; }
die()     { err "$*"; exit 1; }

usage() {
  cat <<'EOF'
DropVault Self-Hosted Installer

Options:
  --domain <host>        Configure automatic HTTPS via Caddy for <host> (ports 80/443)
  --auto-sslip           Configure instant automatic HTTPS using <vps-ip>.sslip.io (no DNS needed)
  --no-tls               Run plain HTTP without Caddy reverse proxy
  --port <port>          App port (default: 3000; HTTP port when --no-tls is used)
  --refresh-cli          Replace only the installed management CLI, preserving its settings
  --native               Install native Node.js 22 + systemd service (default, lowest RAM)
  --docker               Install with Docker Compose
  --data-dir <path>      Persistent storage directory (default: /var/lib/dropvault)
  --install-dir <path>   Application directory (default: /opt/dropvault)
  --decoy-digest <hex>   Optional custom DECOY_UNLOCK_DIGEST
  --quota-bytes <bytes>  Optional STORAGE_QUOTA_BYTES override
  -y, --yes              Non-interactive mode (accept defaults for unset options)
  -h, --help             Show this help message
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --domain)        DOMAIN="${2:-}"; TLS_MODE="domain"; shift 2 ;;
    --auto-sslip)    TLS_MODE="sslip"; shift ;;
    --no-tls)        TLS_MODE="none"; shift ;;
    --port)          PORT="${2:-3000}"; shift 2 ;;
    --refresh-cli)   REFRESH_CLI=1; NON_INTERACTIVE=1; shift ;;
    --native)        MODE="native"; shift ;;
    --docker)        MODE="docker"; shift ;;
    --data-dir)      DATA_DIR="${2:-/var/lib/dropvault}"; shift 2 ;;
    --install-dir)   INSTALL_DIR="${2:-/opt/dropvault}"; shift 2 ;;
    --decoy-digest)  DECOY_DIGEST="${2:-}"; shift 2 ;;
    --quota-bytes)   STORAGE_QUOTA="${2:-}"; shift 2 ;;
    -y|--yes)        NON_INTERACTIVE="1"; shift ;;
    -h|--help)       usage; exit 0 ;;
    *)               die "Unknown argument: $1 (use --help)" ;;
  esac
done

# Verify Linux
if [ "$(uname -s)" != "Linux" ]; then
  die "This installer targets Linux VPS hosts. On macOS/Windows, run: npm install && npm run build && npm start"
fi

# Privilege helper
if [ "$(id -u)" -eq 0 ]; then
  SUDO=""
else
  if command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
    info "Using sudo for system installation steps..."
    $SUDO -v || die "sudo authentication failed"
  else
    die "Please run as root or install sudo."
  fi
fi

# Detect package manager
PKG_MGR=""
if command -v apt-get >/dev/null 2>&1; then
  PKG_MGR="apt"
elif command -v dnf >/dev/null 2>&1; then
  PKG_MGR="dnf"
elif command -v yum >/dev/null 2>&1; then
  PKG_MGR="yum"
fi

detect_public_ip() {
  local ip=""
  for url in "https://api.ipify.org" "https://ifconfig.me/ip" "https://icanhazip.com"; do
    ip="$(curl -4 -fsSL --max-time 5 "$url" 2>/dev/null | tr -d '[:space:]' || true)"
    if [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      echo "$ip"
      return 0
    fi
  done
  hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1"
}

prompt_tty() {
  local prompt_msg="$1"
  local default_val="${2:-}"
  local reply=""
  if [ "$NON_INTERACTIVE" = "1" ] || [ ! -r /dev/tty ]; then
    echo "$default_val"
    return 0
  fi
  printf "%b" "$prompt_msg" >/dev/tty
  IFS= read -r reply </dev/tty || true
  if [ -z "$reply" ]; then
    echo "$default_val"
  else
    echo "$reply"
  fi
}

echo ""
echo -e "${CYAN}${BOLD}╔══════════════════════════════════════════════════════════╗${NC}"
echo -e "${CYAN}${BOLD}║           DropVault Self-Hosted VPS Installer            ║${NC}"
echo -e "${CYAN}${BOLD}╚══════════════════════════════════════════════════════════╝${NC}"
echo ""

# Interactive wizard when flags were not explicitly supplied
if [ "$NON_INTERACTIVE" != "1" ] && [ -r /dev/tty ]; then
  if [ -z "$MODE" ]; then
    echo -e "${BOLD}1) Choose installation mode:${NC}"
    echo "   [1] Native Node.js 22 + systemd (Recommended — fastest, ~45 MB RAM)"
    echo "   [2] Docker Compose"
    mode_choice="$(prompt_tty "   Select [1/2] (default: 1): " "1")"
    case "$mode_choice" in
      2|docker) MODE="docker" ;;
      *)        MODE="native" ;;
    esac
    echo ""
  fi

  if [ -z "$TLS_MODE" ]; then
    echo -e "${BOLD}2) Choose HTTPS / Domain setup:${NC}"
    echo "   (Note: Browser zero-knowledge encryption requires HTTPS)"
    echo "   [1] Custom domain with automatic Let's Encrypt HTTPS (Caddy)"
    echo "   [2] Instant HTTPS with zero DNS setup (<vps-ip>.sslip.io + Caddy)"
    echo "   [3] Plain HTTP only (no reverse proxy — e.g. behind your own proxy/tunnel)"
    tls_choice="$(prompt_tty "   Select [1/2/3] (default: 2): " "2")"
    case "$tls_choice" in
      1)
        TLS_MODE="domain"
        DOMAIN="$(prompt_tty "   Enter your domain (e.g. vault.example.com): " "")"
        [ -n "$DOMAIN" ] || die "Domain cannot be empty when option 1 is selected."
        ;;
      3)
        TLS_MODE="none"
        PORT="$(prompt_tty "   HTTP port to listen on (default: ${PORT}): " "$PORT")"
        ;;
      *)
        TLS_MODE="sslip"
        ;;
    esac
    echo ""
  fi
else
  [ -n "$MODE" ] || MODE="native"
  [ -n "$TLS_MODE" ] || TLS_MODE="none"
fi

# Resolve sslip.io domain if requested
PUBLIC_IP=""
if [ "$REFRESH_CLI" = 0 ]; then PUBLIC_IP="$(detect_public_ip)"; fi
if [ "$TLS_MODE" = "sslip" ]; then
  if [[ "$PUBLIC_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] && [ "$PUBLIC_IP" != "127.0.0.1" ]; then
    DOMAIN="${PUBLIC_IP//./-}.sslip.io"
    info "Using zero-DNS HTTPS domain: ${BOLD}${DOMAIN}${NC}"
  else
    warn "Could not detect a public IPv4 address for sslip.io; falling back to plain HTTP on port ${PORT}."
    TLS_MODE="none"
  fi
fi

# Ensure basic prerequisites (curl, git, tar, xz, ca-certificates)
ensure_base_packages() {
  local missing=()
  for bin in curl git tar xz; do
    command -v "$bin" >/dev/null 2>&1 || missing+=("$bin")
  done
  if [ ${#missing[@]} -eq 0 ]; then
    return 0
  fi
  info "Installing prerequisites: ${missing[*]}..."
  case "$PKG_MGR" in
    apt)
      $SUDO apt-get update -qq
      $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl git ca-certificates tar xz-utils gnupg
      ;;
    dnf)
      $SUDO dnf install -y -q curl git ca-certificates tar xz
      ;;
    yum)
      $SUDO yum install -y -q curl git ca-certificates tar xz
      ;;
    *)
      die "Please install manually: ${missing[*]}"
      ;;
  esac
}

node_version_ok() {
  command -v node >/dev/null 2>&1 || return 1
  local ver major minor
  ver="$(node -v | sed 's/^v//')"
  major="${ver%%.*}"
  minor="$(echo "$ver" | cut -d. -f2)"
  if [ "$major" -gt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -ge 13 ]; }; then
    return 0
  fi
  return 1
}

install_node22() {
  if node_version_ok; then
    ok "Node.js $(node -v) is already installed."
    return 0
  fi
  info "Installing Node.js 22 LTS..."
  if [ "$PKG_MGR" = "apt" ]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash - >/dev/null
    $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs
  elif [ "$PKG_MGR" = "dnf" ] || [ "$PKG_MGR" = "yum" ]; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | $SUDO -E bash - >/dev/null
    $SUDO "$PKG_MGR" install -y -q nodejs
  else
    # Fallback: official Node.js binary tarball
    local arch node_arch latest
    arch="$(uname -m)"
    case "$arch" in
      x86_64)  node_arch="x64" ;;
      aarch64|arm64) node_arch="arm64" ;;
      *) die "Unsupported CPU architecture: $arch" ;;
    esac
    latest="$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep "linux-${node_arch}.tar.xz" | head -n1 | awk '{print $2}')"
    [ -n "$latest" ] || die "Could not resolve latest Node 22 tarball"
    curl -fsSL "https://nodejs.org/dist/latest-v22.x/${latest}" -o "/tmp/${latest}"
    $SUDO tar -xJf "/tmp/${latest}" -C /usr/local --strip-components=1
    rm -f "/tmp/${latest}"
  fi
  node_version_ok || die "Node.js >= 22.13 is required, found: $(node -v 2>/dev/null || echo none)"
  ok "Installed Node.js $(node -v)"
}

install_docker() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    ok "Docker and Docker Compose are already installed."
    return 0
  fi
  info "Installing Docker Engine..."
  curl -fsSL https://get.docker.com | $SUDO sh
  $SUDO systemctl enable --now docker >/dev/null 2>&1 || true
  ok "Docker installed."
}

install_caddy() {
  if command -v caddy >/dev/null 2>&1; then
    ok "Caddy is already installed."
    return 0
  fi
  info "Installing Caddy for automatic HTTPS..."
  if [ "$PKG_MGR" = "apt" ]; then
    $SUDO apt-get update -qq
    $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https curl
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | $SUDO gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | $SUDO tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
    $SUDO apt-get update -qq
    $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y -qq caddy
  elif [ "$PKG_MGR" = "dnf" ]; then
    $SUDO dnf install -y -q 'dnf-command(copr)' || true
    $SUDO dnf copr enable -y @caddy/caddy
    $SUDO dnf install -y -q caddy
  elif [ "$PKG_MGR" = "yum" ]; then
    $SUDO yum install -y -q yum-plugin-copr || true
    $SUDO yum copr enable -y @caddy/caddy
    $SUDO yum install -y -q caddy
  else
    die "Unsupported package manager for automatic Caddy install. Re-run with --no-tls or --docker."
  fi
  ok "Caddy installed."
}

open_firewall_ports() {
  if command -v ufw >/dev/null 2>&1 && $SUDO ufw status 2>/dev/null | grep -qi "Status: active"; then
    for p in "$@"; do
      $SUDO ufw allow "$p" >/dev/null 2>&1 || true
    done
    info "Updated UFW firewall rules for ports: $*"
  elif command -v firewall-cmd >/dev/null 2>&1 && $SUDO firewall-cmd --state >/dev/null 2>&1; then
    for p in "$@"; do
      $SUDO firewall-cmd --permanent --add-port="$p" >/dev/null 2>&1 || true
    done
    $SUDO firewall-cmd --reload >/dev/null 2>&1 || true
    info "Updated firewalld rules for ports: $*"
  fi
}

# Native installs belong to the service account. Docker and fresh clones use root.
# Keep Git's ownership checks enabled and never run hooks as an arbitrary owner.
repo_exec() {
  local owner metadata_owner
  owner=$($SUDO stat -c %u -- "$INSTALL_DIR") || return 1
  metadata_owner=$($SUDO stat -c %u -- "$INSTALL_DIR/.git") || return 1
  if [ "$owner" != "$metadata_owner" ]; then
    echo "Ownership differs between $INSTALL_DIR and its .git directory." >&2
    return 1
  fi
  if [ "$owner" = 0 ]; then
    $SUDO "$@"
  elif [ "$owner" = "$(id -u "$SERVICE_USER")" ]; then
    if [ -n "$SUDO" ]; then
      sudo -H -u "$SERVICE_USER" -- "$@"
    else
      runuser -u "$SERVICE_USER" -- "$@"
    fi
  else
    echo "Unexpected owner (UID $owner) for $INSTALL_DIR. Expected root or $SERVICE_USER." >&2
    return 1
  fi
}

sync_repo() {
  if [ -d "${INSTALL_DIR}/.git" ]; then
    info "Updating existing repository in ${INSTALL_DIR}..."
    repo_exec git -C "$INSTALL_DIR" fetch --depth=1 origin "$REPO_BRANCH"
    repo_exec git -C "$INSTALL_DIR" reset --hard "origin/${REPO_BRANCH}"
  else
    info "Cloning DropVault Self-Hosted into ${INSTALL_DIR}..."
    $SUDO mkdir -p "$(dirname "$INSTALL_DIR")"
    $SUDO git clone --depth=1 --branch "$REPO_BRANCH" "$REPO_URL" "$INSTALL_DIR"
  fi
}

wait_for_health() {
  local url="$1"
  info "Waiting for DropVault to pass health check (${url})..."
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      ok "DropVault is healthy and responding!"
      return 0
    fi
    sleep 1
  done
  warn "Health check timed out at ${url}. Check logs with: dropvault logs"
  return 1
}

install_management_cli() {
  local mode="$1"
  local compose_file="$2"

  $SUDO tee /usr/local/bin/dropvault >/dev/null <<EOF
#!/usr/bin/env bash
set -euo pipefail

MODE="${mode}"
INSTALL_DIR="${INSTALL_DIR}"
DATA_DIR="${DATA_DIR}"
COMPOSE_FILE="${compose_file}"

if [ "\$(id -u)" -eq 0 ]; then SUDO=""; else SUDO="sudo"; fi

SERVICE_USER="${SERVICE_USER}"
$(declare -f repo_exec)

case "\${1:-help}" in
  status)
    if [ "\$MODE" = "docker" ]; then
      \$SUDO docker compose -f "\$INSTALL_DIR/\$COMPOSE_FILE" ps
    else
      \$SUDO systemctl status dropvault --no-pager
    fi
    ;;
  logs)
    if [ "\$MODE" = "docker" ]; then
      \$SUDO docker compose -f "\$INSTALL_DIR/\$COMPOSE_FILE" logs -f --tail=100
    else
      \$SUDO journalctl -u dropvault -f -n 100
    fi
    ;;
  restart)
    if [ "\$MODE" = "docker" ]; then
      \$SUDO docker compose -f "\$INSTALL_DIR/\$COMPOSE_FILE" restart
    else
      \$SUDO systemctl restart dropvault
    fi
    echo "DropVault restarted."
    ;;
  update)
    echo "Updating DropVault from GitHub..."
    repo_exec git -C "\$INSTALL_DIR" pull --ff-only
    if [ "\$MODE" = "docker" ]; then
      \$SUDO docker compose -f "\$INSTALL_DIR/\$COMPOSE_FILE" up -d --build
    else
      (cd "\$INSTALL_DIR" && repo_exec npm install && repo_exec npm run build && repo_exec npm prune --omit=dev)
      \$SUDO chown -R ${SERVICE_USER}:${SERVICE_USER} "\$INSTALL_DIR"
      \$SUDO systemctl restart dropvault
    fi
    echo "DropVault updated successfully!"
    ;;
  backup)
    OUT="\${2:-dropvault-backup-\$(date +%Y%m%d-%H%M%S).tar.gz}"
    \$SUDO tar -czf "\$OUT" -C "\$(dirname "\$DATA_DIR")" "\$(basename "\$DATA_DIR")"
    echo "Backup saved to: \$OUT"
    ;;
  uninstall)
    echo "This will stop and remove DropVault from \$INSTALL_DIR."
    read -r -p "Also delete ALL stored files and database in \$DATA_DIR? [y/N]: " del_data
    if [ "\$MODE" = "docker" ]; then
      \$SUDO docker compose -f "\$INSTALL_DIR/\$COMPOSE_FILE" down || true
    else
      \$SUDO systemctl disable --now dropvault || true
      \$SUDO rm -f /etc/systemd/system/dropvault.service
      \$SUDO systemctl daemon-reload
    fi
    \$SUDO rm -rf "\$INSTALL_DIR" /etc/dropvault /usr/local/bin/dropvault
    if [[ "\$del_data" =~ ^[Yy]\$ ]]; then
      \$SUDO rm -rf "\$DATA_DIR"
      echo "Removed DropVault and all data."
    else
      echo "Removed DropVault. Your data was kept at: \$DATA_DIR"
    fi
    ;;
  *)
    echo "DropVault Self-Hosted CLI"
    echo "Usage: dropvault {status|logs|restart|update|backup [file.tar.gz]|uninstall}"
    ;;
esac
EOF
  $SUDO chmod +x /usr/local/bin/dropvault
}

# =============================================================================
# Execute Installation
# =============================================================================

if [ "$REFRESH_CLI" = 1 ]; then
  cli=/usr/local/bin/dropvault
  [ -f "$cli" ] || die "No installed DropVault CLI found."
  # Read the existing settings as data, without sourcing the old script.
  read_setting() {
    sed -n "s/^$1=\"\\([^\"]*\\)\"$/\\1/p" "$cli"
  }
  MODE=$(read_setting MODE)
  INSTALL_DIR=$(read_setting INSTALL_DIR)
  DATA_DIR=$(read_setting DATA_DIR)
  COMPOSE_FILE=$(read_setting COMPOSE_FILE)
  case "$MODE:$COMPOSE_FILE" in
    native:|docker:docker-compose.yml|docker:docker-compose.caddy.yml) ;;
    *) die "Unrecognized installed CLI configuration." ;;
  esac
  for dir in "$INSTALL_DIR" "$DATA_DIR"; do
    [[ "$dir" =~ ^/[a-zA-Z0-9._/[:blank:]-]+$ ]] || die "Unsupported directory in installed CLI."
  done
  [ -d "$INSTALL_DIR/.git" ] || die "Missing checkout at $INSTALL_DIR."
  install_management_cli "$MODE" "$COMPOSE_FILE"
  ok "Management CLI refreshed. Run dropvault update."
  exit 0
fi

ensure_base_packages
sync_repo

if [ "$MODE" = "docker" ]; then
  install_docker
  $SUDO mkdir -p "$DATA_DIR"
  # Container runs as unprivileged 'node' user (UID/GID 1000)
  $SUDO chown -R 1000:1000 "$DATA_DIR"

  if [ "$TLS_MODE" = "domain" ] || [ "$TLS_MODE" = "sslip" ]; then
    COMPOSE_FILE="docker-compose.caddy.yml"
    $SUDO tee "${INSTALL_DIR}/.env" >/dev/null <<EOF
DOMAIN=${DOMAIN}
DATA_DIR=${DATA_DIR}
TRUST_PROXY=true
DECOY_UNLOCK_DIGEST=${DECOY_DIGEST}
STORAGE_QUOTA_BYTES=${STORAGE_QUOTA}
EOF
    $SUDO tee "${INSTALL_DIR}/Caddyfile" >/dev/null <<EOF
${DOMAIN} {
    encode zstd gzip
    reverse_proxy dropvault:3000 {
        flush_interval -1
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-Proto {scheme}
    }
}
EOF
    open_firewall_ports 80/tcp 443/tcp 443/udp
  else
    COMPOSE_FILE="docker-compose.yml"
    $SUDO tee "${INSTALL_DIR}/.env" >/dev/null <<EOF
BIND_HOST=0.0.0.0
PORT=${PORT}
DATA_DIR=${DATA_DIR}
TRUST_PROXY=true
DECOY_UNLOCK_DIGEST=${DECOY_DIGEST}
STORAGE_QUOTA_BYTES=${STORAGE_QUOTA}
EOF
    open_firewall_ports "${PORT}/tcp"
  fi

  info "Building and starting Docker containers..."
  (cd "$INSTALL_DIR" && $SUDO docker compose -f "$COMPOSE_FILE" up -d --build)
  install_management_cli "docker" "$COMPOSE_FILE"

  if [ "$TLS_MODE" = "none" ]; then
    wait_for_health "http://127.0.0.1:${PORT}/healthz" || true
  else
    sleep 3
  fi

else
  # Native Node.js 22 + systemd mode
  install_node22

  if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
    $SUDO useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
  fi

  info "Installing npm dependencies and building DropVault..."
  (
    cd "$INSTALL_DIR"
    repo_exec npm install --no-audit --no-fund
    repo_exec npm run build
    repo_exec npm prune --omit=dev --no-audit --no-fund
  )

  $SUDO mkdir -p "$DATA_DIR" "$CONFIG_DIR"
  $SUDO chown -R "${SERVICE_USER}:${SERVICE_USER}" "$DATA_DIR" "$INSTALL_DIR"
  $SUDO chmod 750 "$DATA_DIR"

  BIND_HOST="0.0.0.0"
  if [ "$TLS_MODE" = "domain" ] || [ "$TLS_MODE" = "sslip" ]; then
    BIND_HOST="127.0.0.1"
  fi

  if [ ! -f "$ENV_FILE" ]; then
    $SUDO tee "$ENV_FILE" >/dev/null <<EOF
NODE_ENV=production
HOST=${BIND_HOST}
PORT=${PORT}
DATA_DIR=${DATA_DIR}
PUBLIC_DIR=${INSTALL_DIR}/public
TRUST_PROXY=true
DECOY_UNLOCK_DIGEST=${DECOY_DIGEST}
STORAGE_QUOTA_BYTES=${STORAGE_QUOTA}
CRON_INTERVAL_MS=3600000
EOF
    $SUDO chmod 640 "$ENV_FILE"
    $SUDO chown "root:${SERVICE_USER}" "$ENV_FILE"
  else
    info "Preserving existing environment file: ${ENV_FILE}"
  fi

  NODE_BIN="$(command -v node)"
  $SUDO tee /etc/systemd/system/dropvault.service >/dev/null <<EOF
[Unit]
Description=DropVault Self-Hosted File & Tool Vault
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_USER}
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=${NODE_BIN} --no-warnings=ExperimentalWarning ${INSTALL_DIR}/dist/server.mjs
Restart=always
RestartSec=3
LimitNOFILE=65536
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=${DATA_DIR}

[Install]
WantedBy=multi-user.target
EOF

  $SUDO systemctl daemon-reload
  $SUDO systemctl enable --now dropvault
  wait_for_health "http://127.0.0.1:${PORT}/healthz" || true

  if [ "$TLS_MODE" = "domain" ] || [ "$TLS_MODE" = "sslip" ]; then
    install_caddy
    if [ -f /etc/caddy/Caddyfile ] && [ ! -f /etc/caddy/Caddyfile.bak ]; then
      $SUDO cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak
    fi
    $SUDO tee /etc/caddy/Caddyfile >/dev/null <<EOF
${DOMAIN} {
    encode zstd gzip
    reverse_proxy 127.0.0.1:${PORT} {
        flush_interval -1
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-Proto {scheme}
    }
}
EOF
    open_firewall_ports 80/tcp 443/tcp 443/udp
    $SUDO systemctl enable --now caddy
    $SUDO systemctl reload caddy || $SUDO systemctl restart caddy
    ok "Caddy HTTPS reverse proxy configured for ${DOMAIN}"
  else
    open_firewall_ports "${PORT}/tcp"
  fi

  install_management_cli "native" ""
fi

# =============================================================================
# Final Summary
# =============================================================================

if [ "$TLS_MODE" = "domain" ] || [ "$TLS_MODE" = "sslip" ]; then
  BASE_URL="https://${DOMAIN}"
else
  BASE_URL="http://${PUBLIC_IP}:${PORT}"
fi

echo ""
echo -e "${GREEN}${BOLD}╔══════════════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}${BOLD}║            DropVault Self-Hosted is LIVE!                ║${NC}"
echo -e "${GREEN}${BOLD}╚══════════════════════════════════════════════════════════╝${NC}"
echo ""
echo -e "  ${BOLD}Public URL (IIS Decoy):${NC}  ${CYAN}${BASE_URL}/${NC}"
echo -e "  ${BOLD}Admin Setup Path:${NC}        ${CYAN}${BASE_URL}/dropvault-admin${NC}"
echo -e "  ${BOLD}Health Check:${NC}            ${CYAN}${BASE_URL}/healthz${NC}"
echo -e "  ${BOLD}Install Directory:${NC}       ${INSTALL_DIR}"
echo -e "  ${BOLD}Data Directory:${NC}          ${DATA_DIR}"
if [ "$MODE" = "native" ]; then
  echo -e "  ${BOLD}Config File:${NC}             ${ENV_FILE}"
fi
echo ""
echo -e "  ${BOLD}Management Commands:${NC}"
echo "    dropvault status     # check service health"
echo "    dropvault logs       # follow live logs"
echo "    dropvault update     # pull latest version & restart"
echo "    dropvault backup     # archive database + stored files"
echo "    dropvault restart    # restart service"
echo "    dropvault uninstall  # remove DropVault"
echo ""
if [ "$TLS_MODE" = "none" ]; then
  echo -e "  ${YELLOW}Tip:${NC} Running over plain HTTP works for standard uploads/tools, but"
  echo "       browser Web Crypto encryption requires HTTPS. Re-run with"
  echo "       --domain your.domain.com or --auto-sslip for instant Let's Encrypt TLS."
  echo ""
fi
echo -e "  ${YELLOW}First-Run Setup:${NC} Open ${BASE_URL}/ to create your admin password and pick"
echo "  your own unique 3-tile IIS decoy unlock pattern (the decoy activates right after setup)."
echo ""
