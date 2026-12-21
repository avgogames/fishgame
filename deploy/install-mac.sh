#!/bin/bash
# FishTank installer for macOS (Intel and Apple Silicon).
#
#   ./deploy/install-mac.sh             install or update, start, open the browser
#   ./deploy/install-mac.sh --lan       same, but reachable from other devices on your Wi-Fi
#   ./deploy/install-mac.sh --port 8080 use another port (default 3000)
#   ./deploy/install-mac.sh status      is it running?
#   ./deploy/install-mac.sh stop|start  stop or start the background service
#   ./deploy/install-mac.sh uninstall   remove the app (asks before deleting drawings)
#
# Installs into ~/Library/Application Support/FishTank and runs as a
# LaunchAgent, so it starts at login and restarts if it crashes.
# Needs no sudo. Uses Homebrew to get Node 22 if a new enough Node is missing.
set -euo pipefail

LABEL="com.fishtank.app"
BASE="$HOME/Library/Application Support/FishTank"
APP="$BASE/app"
DATA="$BASE/data"
ENV_FILE="$BASE/settings.env"
LOGS="$HOME/Library/Logs/FishTank"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DOMAIN="gui/$(id -u)"

say()  { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || fail "this script is for macOS. On Linux use deploy/setup.sh."

setting() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tail -1 || true; }
port()    { p="$(setting PORT)"; echo "${p:-3000}"; }

healthy() { curl -fsS "http://127.0.0.1:$(port)/api/health" >/dev/null 2>&1; }

service_stop()  { launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true; }
service_start() {
  [ -f "$PLIST" ] || fail "FishTank is not installed. Run this script without arguments first."
  service_stop
  launchctl bootstrap "$DOMAIN" "$PLIST"
  say "Waiting for FishTank to start..."
  for _ in $(seq 1 30); do healthy && return 0; sleep 1; done
  fail "it did not start. Look at $LOGS/fishtank.log"
}

# Node >= 22.5 is required for the built-in SQLite module.
node_ok() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=5)?0:1)' 2>/dev/null; }
find_node() {
  for n in "$(command -v node 2>/dev/null || true)" /opt/homebrew/opt/node@22/bin/node /usr/local/opt/node@22/bin/node; do
    [ -n "$n" ] && [ -x "$n" ] && node_ok "$n" && { echo "$n"; return 0; }
  done
  return 1
}

install() {
  local lan="$1" want_port="$2" node npm_bin
  [ -f "$SRC/package.json" ] && [ -f "$SRC/server/index.js" ] || fail "run this from the unpacked fishtank folder."

  if ! node="$(find_node)"; then
    if ! command -v brew >/dev/null 2>&1; then
      fail "Node.js 22.5 or newer is needed. Install Homebrew (https://brew.sh) and run this again,
       or install Node 22 LTS from https://nodejs.org."
    fi
    say "Installing Node 22 with Homebrew..."
    brew install node@22
    node="$(find_node)" || fail "Node 22 was installed but could not be found."
  fi
  say "Using Node $("$node" -v) at $node"
  npm_bin="$(dirname "$node")/npm"
  [ -x "$npm_bin" ] || npm_bin="$(command -v npm)" || fail "npm not found next to $node"

  mkdir -p "$APP" "$DATA" "$LOGS" "$HOME/Library/LaunchAgents"

  # Settings: created once, then kept across updates. A fixed cookie secret keeps
  # each visitor's "my fish" after restarts.
  if [ ! -f "$ENV_FILE" ]; then
    umask 077
    {
      echo "PORT=${want_port:-3000}"
      echo "HOST=127.0.0.1"
      echo "COOKIE_SECRET=$(openssl rand -hex 32)"
      echo "ADMIN_TOKEN=$(openssl rand -hex 24)"
    } > "$ENV_FILE"
    umask 022
  fi
  if [ -n "$want_port" ]; then sed -i '' "s/^PORT=.*/PORT=$want_port/" "$ENV_FILE"; fi
  if [ "$lan" = 1 ]; then sed -i '' "s/^HOST=.*/HOST=0.0.0.0/" "$ENV_FILE"; fi

  service_stop
  say "Copying the app..."
  rsync -a --delete --exclude node_modules --exclude data --exclude dist \
    --exclude .env --exclude backups "$SRC/" "$APP/"

  say "Installing dependencies..."
  (cd "$APP" && PATH="$(dirname "$node"):$PATH" "$npm_bin" ci --omit=dev --no-audit --no-fund --no-update-notifier --loglevel=error)

  # Build the LaunchAgent. Values are XML-escaped in case a path contains & or <.
  esc() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
  local envxml="" key val
  while IFS='=' read -r key val; do
    [ -n "$key" ] && envxml="$envxml    <key>$(esc "$key")</key><string>$(esc "$val")</string>
"
  done < "$ENV_FILE"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(esc "$node")</string>
    <string>--disable-warning=ExperimentalWarning</string>
    <string>server/index.js</string>
  </array>
  <key>WorkingDirectory</key><string>$(esc "$APP")</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>DATA_DIR</key><string>$(esc "$DATA")</string>
$envxml  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>$(esc "$LOGS/fishtank.log")</string>
  <key>StandardErrorPath</key><string>$(esc "$LOGS/fishtank.log")</string>
</dict>
</plist>
EOF
  plutil -lint "$PLIST" >/dev/null || fail "the generated LaunchAgent is invalid: $PLIST"

  service_start
  local url="http://localhost:$(port)"
  say "FishTank is running at $url"
  if [ "$(setting HOST)" = "0.0.0.0" ]; then
    local ip; ip="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
    [ -n "$ip" ] && say "Other devices on your network: http://$ip:$(port)  (allow Node in the macOS firewall if asked)"
  fi
  echo "    Data:     $DATA"
  echo "    Settings: $ENV_FILE  (admin token is in here)"
  echo "    Logs:     $LOGS/fishtank.log"
  echo "    It starts automatically when you log in. Stop it with: $0 stop"
  open "$url" 2>/dev/null || true
}

uninstall() {
  service_stop
  rm -f "$PLIST"
  rm -rf "$APP"
  say "Removed the app and its background service."
  if [ -d "$DATA" ]; then
    printf 'Also delete all drawings and the database in %s? This cannot be undone. Type "delete" to confirm: ' "$DATA"
    read -r answer
    if [ "$answer" = "delete" ]; then rm -rf "$BASE" "$LOGS"; say "Deleted all FishTank data."
    else say "Kept your data in $DATA (reinstalling will pick it up)."; fi
  fi
}

cmd="install"; lan=0; want_port=""
while [ $# -gt 0 ]; do
  case "$1" in
    install|uninstall|status|start|stop) cmd="$1" ;;
    --lan) lan=1 ;;
    --port) shift; [[ "${1:-}" =~ ^[0-9]{2,5}$ ]] || fail "--port needs a number"; want_port="$1" ;;
    -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown option: $1 (try --help)" ;;
  esac
  shift
done

case "$cmd" in
  install)   install "$lan" "$want_port" ;;
  uninstall) uninstall ;;
  start)     service_start; say "Running at http://localhost:$(port)" ;;
  stop)      service_stop; say "Stopped. It will start again at next login; run '$0 start' to start it now." ;;
  status)    if healthy; then say "Running at http://localhost:$(port)"; else say "Not running."; fi ;;
esac
