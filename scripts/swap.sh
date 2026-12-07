#!/bin/bash
# Run by Argon's "Restart to update": waits for Argon to quit, moves the current
# app to ~/Argon/backups/Argon-previous.app (replacing the older backup), puts the
# tested new build in its place and reopens Argon. If the copy fails, the
# previous version is put back.
PID="$1"; NEW="$2"; APP="${3:-/Applications/Argon.app}"
BK="$HOME/Argon/backups"
for _ in $(seq 1 100); do kill -0 "$PID" 2>/dev/null || break; sleep 0.2; done
[ -d "$NEW" ] || exit 1
mkdir -p "$BK"
rm -rf "${BK:?}/Argon-previous.app"
if mv "$APP" "$BK/Argon-previous.app"; then
  if ! ditto "$NEW" "$APP"; then
    rm -rf "${APP:?}"                          # half-copied new app
    mv "$BK/Argon-previous.app" "$APP"         # put the previous version back
  fi
fi
open -a "$APP"
