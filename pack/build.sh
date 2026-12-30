#!/bin/sh
# Builds the files that people download into dist/. sh pack/build.sh
# On a Mac it makes the files for the Mac, and anywhere else those for Windows and Linux: only a Mac can seal an application.
set -eu
cd "$(dirname "$0")/.."
rm -rf dist
mkdir dist
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
go build -C pack -o "$tmp/pack" .
# make <app> <system> <processor> <file> [flags for the linker]
make() { CGO_ENABLED=0 GOOS=$2 GOARCH=$3 go build -C apps -trimpath -buildvcs=false -ldflags "-s -w ${5:-}" -o "$4" "./$1"; }

for app in "Small talk" "Sum up"; do
  id=$(echo "$app" | tr 'S ' 's-') file=dist/$(echo "$app" | tr ' ' -)
  if [ "$(uname)" = Darwin ]; then
    at="$tmp/$app.app"
    mkdir -p "$at/Contents/MacOS" "$at/Contents/Resources"
    make "$id" darwin amd64 "$tmp/amd64"
    make "$id" darwin arm64 "$tmp/arm64"
    lipo -create "$tmp/amd64" "$tmp/arm64" -output "$at/Contents/MacOS/$id"
    "$tmp/pack" mac "$app" "$at/Contents/Resources/icon.icns"
    cat > "$at/Contents/Info.plist" <<END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>$id</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundleIdentifier</key><string>dev.anyowl.sample.$id</string>
<key>CFBundleName</key><string>$app</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
END
    # Without this seal, a Mac calls the application damaged and offers no way to open it.
    codesign --force --sign - "$at"
    codesign --verify --strict "$at"
    ditto -c -k --keepParent "$at" "$file-Mac.zip"
  else
    "$tmp/pack" windows "$app" "apps/$id"
    make "$id" windows amd64 "$PWD/$file-Windows.exe" "-H windowsgui" # No black window beside the browser.
    rm "apps/$id"/*.syso
    for one in amd64:x86_64 arm64:aarch64; do
      make "$id" linux "${one%:*}" "$tmp/$id"
      tar -C "$tmp" -czf "$file-Linux-${one#*:}.tar.gz" "$id"
    done
  fi
done
ls -l dist
