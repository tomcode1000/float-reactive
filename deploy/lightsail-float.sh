#!/usr/bin/env bash
# Adds the Float website to the existing Lightsail server (the one already running other sites behind
# Caddy). Run on the server (Lightsail "Connect using SSH"):
#   curl -fsSL https://raw.githubusercontent.com/tomcode1000/float-reactive/main/deploy/lightsail-float.sh | bash
#
# What it does, without touching the other sites:
#   - clones github.com/tomcode1000/float-reactive to /opt/float (or pulls if it is already there)
#   - the site is static (web/, data included), so Caddy serves the files directly: no service to run
#   - APPENDS one site to the Caddyfile (HTTPS via Let's Encrypt), validates it, reloads Caddy,
#     and restores the previous Caddyfile if validation fails
set -euo pipefail

APP=/opt/float
IP_DASHED="$(curl -fsS https://checkip.amazonaws.com | tr -d '\n' | tr . -)"
SITE="${FLOAT_SITE:-float.${IP_DASHED}.sslip.io}"
echo "site: https://$SITE"

command -v caddy >/dev/null || { echo "Caddy is not installed on this server."; exit 1; }
command -v git >/dev/null || sudo apt-get install -y git

if [ ! -d "$APP/.git" ]; then
  # The site needs only web/; the Solidity library submodule is not fetched.
  sudo git clone --depth 1 https://github.com/tomcode1000/float-reactive.git "$APP"
  sudo chown -R "$USER":"$USER" "$APP"
else
  git -C "$APP" pull --ff-only
fi
# Caddy runs as its own user; it only needs to read the web folder.
sudo chmod -R o+rX "$APP/web"
sudo chmod o+x /opt "$APP"

CF=/etc/caddy/Caddyfile
if ! grep -q "$SITE" "$CF"; then
  BACKUP="$CF.bak-float-$(date +%s)"
  sudo cp "$CF" "$BACKUP"
  sudo tee -a "$CF" >/dev/null <<CADDY

# --- Float (added by deploy/lightsail-float.sh) ---
$SITE {
  root * $APP/web
  encode gzip
  file_server
  @images path *.jpg *.svg
  header @images Cache-Control "public, max-age=86400"
  header /data/* Cache-Control "no-cache"
  header {
    X-Content-Type-Options nosniff
    Referrer-Policy strict-origin-when-cross-origin
    X-Frame-Options SAMEORIGIN
  }
}
CADDY
  if ! sudo caddy validate --config "$CF" --adapter caddyfile; then
    echo "Caddyfile did not validate; restoring the previous one."
    sudo cp "$BACKUP" "$CF"
    exit 1
  fi
fi
sudo systemctl reload caddy

echo
echo "Done. Float is at https://$SITE"
echo "Update later with: bash $APP/deploy/update-float.sh"
