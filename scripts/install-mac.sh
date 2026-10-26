#!/usr/bin/env bash
# Builds Spidey and installs it so it appears by itself after every login.
#
#   npm run app:install
#
# 1. builds the app and packages it for Apple Silicon with electron-builder
# 2. signs it with the local "Spidey Local Signing" certificate (scripts/make-signing-cert.sh makes
#    it once), so macOS remembers "Always Allow" for the keychain item that holds the API keys
#    across reinstalls; without the certificate it signs ad hoc, and macOS asks after every install
# 3. copies it to ~/Applications/Spidey.app, replacing an older copy
# 4. launches it once, passing the keys from .env so they move into the macOS Keychain; on that
#    first run Spidey writes ~/Library/LaunchAgents/com.het.spidey.plist, which opens it at login
#
# Uninstall: quit Spidey, then
#   rm -rf ~/Applications/Spidey.app ~/Library/LaunchAgents/com.het.spidey.plist
set -euo pipefail
cd "$(dirname "$0")/.."
unset ELECTRON_RUN_AS_NODE

APP_DIR="$HOME/Applications"
TARGET="$APP_DIR/Spidey.app"

echo "building"
npm run build >/dev/null
npx electron-builder --mac dir --arm64 --publish never >/dev/null

BUILT="$(ls -d dist/mac-arm64/Spidey.app 2>/dev/null || ls -d dist/mac/Spidey.app)"
IDENTITY="-"
if security find-certificate -c "Spidey Local Signing" >/dev/null 2>&1; then IDENTITY="Spidey Local Signing"; fi
echo "signing $BUILT with ${IDENTITY/#-/an ad hoc signature}"
if ! codesign --force --deep --sign "$IDENTITY" "$BUILT"; then
  # The certificate needs a one-time password prompt that only a Terminal window can show.
  echo "could not use $IDENTITY here, so signing ad hoc; run npm run app:install from Terminal to fix that"
  codesign --force --deep --sign - "$BUILT"
fi

if pgrep -f "$TARGET/Contents/MacOS/Spidey" >/dev/null; then
  echo "quitting the running Spidey"
  osascript -e 'quit app "Spidey"' || true
  sleep 2
  pkill -f "$TARGET/Contents/MacOS/Spidey" || true
fi

mkdir -p "$APP_DIR"
rm -rf "$TARGET"
cp -R "$BUILT" "$TARGET"
xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true
echo "installed $TARGET"

# First launch: hand over the .env values once. Spidey stores keys in the Keychain and never
# reads .env again.
ENV_ARGS=()
if [ -f .env ]; then
  while IFS='=' read -r key value; do
    case "$key" in
      GEMINI_API_KEY|GROQ_API_KEY|SARVAM_API_KEY|FISH_API_KEY|LLM_MODEL|LLM_PROVIDER)
        [ -n "$value" ] && ENV_ARGS+=(--env "$key=$value")
        ;;
    esac
  done < <(grep -E '^[A-Z_]+=' .env)
fi
open "${ENV_ARGS[@]}" -a "$TARGET"
echo "Spidey is running. It now opens by itself after every login."
