# Martyn research releases

The release workflow runs on `main` and leaves a draft for publication. Update the version in the root package and lockfile before starting a new release. Use a new tag for each release.

## Sign on a Mac

Use macOS 26 with Xcode, the Node version in `.node-version`, a Developer ID Application certificate in Keychain, and an authenticated App Store Connect CLI (`asc`) for the same Apple team. Run from a clean checkout of the release commit on `main`. The signing key stays in Keychain.

```bash
set -euo pipefail
commit=$(git rev-parse HEAD)
test "$commit" = "$(gh api repos/Eldergenix/Martyn/commits/main --jq .sha)"
version=$(node -p 'require("./package.json").version.split("-")[0]')
npm ci --ignore-scripts --no-audit --no-fund
npm ci --prefix scripts/release --ignore-scripts --no-audit --no-fund
for arch in arm64 x64; do
  export MARTYN_MAC_ARCH="$arch"
  node scripts/release/package.mjs
  bash scripts/release/notarize-mac.sh
  node scripts/release/verify-mac.mjs
done
gh release create "v$version" --draft --target "$commit" --title "Martyn $version" \
  --notes "Desktop research workspace for macOS, Windows and Linux." \
  .build/downloads/Martyn-macOS-{arm64,x64}.dmg
gh workflow run martyn-release.yml --ref main -f prepared_macs=true
```

If Apple is still processing an upload when the command times out, check `asc notarization list` and `asc notarization status --id ID`. After acceptance, staple the ticket with `xcrun stapler staple .build/packages/Martyn-macOS-$MARTYN_MAC_ARCH.dmg` and continue with verification. Keep the original signed file until Apple responds.

## Sign on hosted runners

For teams with a dedicated CI certificate, set the Actions secrets `MAC_CERTIFICATE_BASE64` (encrypted P12 file in Base64), `MAC_CERTIFICATE_PASSWORD`, `APPLE_API_KEY_BASE64` (App Store Connect team key in Base64), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`. Run **Martyn desktop release** with **Use signed, notarized Macs from a draft** unchecked.

Both paths verify the signed disk image, ticket, app identity, version, processor and dictation helper. Each native Mac runner launches the app from its disk image. The final job adds the Windows and Linux installers and checksums to the draft. Review those files before publishing.
