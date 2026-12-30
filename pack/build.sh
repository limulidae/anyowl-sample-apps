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
# make <folder> <system> <processor> <file> [flags for the linker]
make() { CGO_ENABLED=0 GOOS=$2 GOARCH=$3 go build -C "$1" -trimpath -buildvcs=false -ldflags "-s -w ${5:-}" -o "$4" .; }

if [ "$(uname)" = Darwin ]; then
  both() { make "$1" darwin amd64 "$tmp/amd64"; make "$1" darwin arm64 "$tmp/arm64"; lipo -create "$tmp/amd64" "$tmp/arm64" -output "$2"; }
  app="$tmp/Small talk.app"
  mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
  both small-talk "$app/Contents/MacOS/small-talk"
  "$tmp/pack" mac "Small talk" "$app/Contents/Resources/icon.icns"
  cat > "$app/Contents/Info.plist" <<END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>small-talk</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundleIdentifier</key><string>dev.anyowl.sample.small-talk</string>
<key>CFBundleName</key><string>Small talk</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
END
  # Without this seal, a Mac calls the application damaged and offers no way to open it.
  codesign --force --sign - "$app"
  codesign --verify --strict "$app"
  ditto -c -k --keepParent "$app" dist/Small-talk-Mac.zip
  both sum-up/go "$tmp/Sum up"
  codesign --force --sign - "$tmp/Sum up"
  ditto -c -k "$tmp/Sum up" dist/Sum-up-Mac.zip
else
  "$tmp/pack" windows "Small talk" small-talk
  "$tmp/pack" windows "Sum up" sum-up/go
  make small-talk windows amd64 "$PWD/dist/Small-talk-Windows.exe" "-H windowsgui" # No black window beside the browser.
  make sum-up/go windows amd64 "$PWD/dist/Sum-up-Windows.exe"
  rm small-talk/*.syso sum-up/go/*.syso
  for one in amd64:x86_64 arm64:aarch64; do
    make small-talk linux "${one%:*}" "$tmp/small-talk"
    make sum-up/go linux "${one%:*}" "$tmp/sum-up"
    tar -C "$tmp" -czf "dist/Small-talk-Linux-${one#*:}.tar.gz" small-talk
    tar -C "$tmp" -czf "dist/Sum-up-Linux-${one#*:}.tar.gz" sum-up
  done
fi
ls -l dist
