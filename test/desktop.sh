#!/bin/sh
# What a person sees on a Mac: the page in their own browser, and before that the warning, since nobody signed what they downloaded.
set -u
mkdir -p pictures "$HOME/Downloads" "$HOME/Allowed"
shot() { screencapture -x -t jpg "pictures/mac-$1.jpg"; sips -Z 1400 "pictures/mac-$1.jpg" >/dev/null; }
for one in "Small talk" "Sum up"; do
  id=$(echo "$one" | tr 'S ' 's-') zip="dist/$(echo "$one" | tr ' ' -)-Mac.zip"
  ditto -x -k "$zip" "$HOME/Allowed"
  ditto -x -k "$zip" "$HOME/Downloads"
  running() { pgrep -f "$HOME/Allowed/$one.app/Contents/MacOS"; }

  # As if it had been allowed.
  open "$HOME/Allowed/$one.app"; sleep 13; shot "$id-open"
  before=$(running) || { echo "NOT  $one does not run"; exit 1; }
  open "$HOME/Allowed/$one.app"; sleep 4
  [ "$(running)" = "$before" ] || { echo "NOT  opened twice, $one runs twice"; exit 1; }
  killall Safari "Google Chrome" firefox 2>/dev/null; sleep 14
  running && { echo "NOT  $one still runs without its page"; exit 1; }
  echo "ok   $one opens the browser, and ends with it"
done
# As they come from the internet.
for one in "Small talk" "Sum up"; do
  xattr -r -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;" "$HOME/Downloads/$one.app"
  open "$HOME/Downloads/$one.app" & sleep 8
  shot "warning-$(echo "$one" | tr 'S ' 's-')"
done
exit 0
