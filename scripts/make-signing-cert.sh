#!/usr/bin/env bash
# Creates a local code signing certificate, "Spidey Local Signing", in your login keychain. Once.
#
#   bash scripts/make-signing-cert.sh
#
# Why: an ad-hoc signature changes with every build, so macOS treats each reinstall as a new app
# and asks again for the keychain item that holds Spidey's encrypted API keys. While that prompt
# waits, Spidey cannot start. Signed with one fixed certificate, "Always Allow" is remembered across
# reinstalls. The certificate is self-signed, lives only on this Mac and is good for nothing else.
set -euo pipefail

NAME="Spidey Local Signing"
KEYCHAIN="$HOME/Library/Keychains/login.keychain-db"

if security find-certificate -c "$NAME" "$KEYCHAIN" >/dev/null 2>&1; then
  echo "$NAME already exists"
  exit 0
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
PASS="$(openssl rand -hex 16)"

cat > "$WORK/cert.cnf" <<EOF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $NAME
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
EOF

openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -config "$WORK/cert.cnf" -keyout "$WORK/key.pem" -out "$WORK/cert.pem" 2>/dev/null
# -legacy keeps the PKCS#12 readable by the macOS `security` tool.
openssl pkcs12 -export -legacy -inkey "$WORK/key.pem" -in "$WORK/cert.pem" -name "$NAME" -out "$WORK/cert.p12" -passout "pass:$PASS" 2>/dev/null \
  || openssl pkcs12 -export -inkey "$WORK/key.pem" -in "$WORK/cert.pem" -name "$NAME" -out "$WORK/cert.p12" -passout "pass:$PASS"
security import "$WORK/cert.p12" -k "$KEYCHAIN" -P "$PASS" -T /usr/bin/codesign >/dev/null
echo "created $NAME"
