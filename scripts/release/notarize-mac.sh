#!/bin/bash
# Run from the repository root, after package.mjs. The local path uses the
# active App Store Connect CLI account without exporting a signing key.
set -euo pipefail
arch=${MARTYN_MAC_ARCH:-$(node -p process.arch)}
[[ "$arch" == arm64 || "$arch" == x64 ]]
image=".build/packages/Martyn-macOS-$arch.dmg"
codesign --verify --strict -R '=anchor apple generic and certificate leaf[subject.OU] = "Y92483U7GL" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' "$image"
if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
  : "${APPLE_API_KEY_BASE64:?Missing Apple notarization key}"
  umask 077
  key=$(mktemp "$RUNNER_TEMP/martyn-notary.XXXXXXXX")
  trap 'rm -f "$key"' EXIT
  printf %s "$APPLE_API_KEY_BASE64" | base64 -D > "$key"
  unset APPLE_API_KEY_BASE64
  xcrun notarytool submit "$image" --key "$key" --key-id "$APPLE_API_KEY_ID" \
    --issuer "$APPLE_API_ISSUER" --wait --timeout 30m
else
  asc notarization submit --file "$image" --wait --timeout 30m
fi
xcrun stapler staple "$image"
