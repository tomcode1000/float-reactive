#!/usr/bin/env bash
# Pull the latest Float website. Static files: Caddy serves the new version immediately.
# Run on the server: bash /opt/float/deploy/update-float.sh
set -euo pipefail
git -C /opt/float pull --ff-only
sudo chmod -R o+rX /opt/float/web
echo "Updated to $(git -C /opt/float log -1 --format='%h %s')"
