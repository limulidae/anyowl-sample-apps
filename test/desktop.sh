#!/bin/sh
# What a person sees on a Mac when they open what they downloaded: first the warning, then the page in their own browser.
set -u
mkdir -p pictures/ "$HOME/Downloads"
shot() { screencapture -x -t jpg "pictures/mac-$1.jpg"; sips -Z 1400 "pictures/mac-$1.jpg" >/dev/null; }
mark() { xattr -r -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;" "$1"; }
running() { pgrep -f 'Small talk.app/Contents/MacOS' >/dev/null; }
cd "$HOME/Downloads" && ditto -x -k "$OLDPWD/dist/Small-talk-Mac.zip" . && ditto -x -k "$OLDPWD/dist/Sum-up-Mac.zip" . && cd "$OLDPWD"
app="$HOME/Downloads/Small talk.app"
mark "$app"; mark "$HOME/Downloads/Sum up"
spctl --assess --type execute --verbose=2 "$app"
open "$app" & sleep 10; shot small-talk-downloaded; killall CoreServicesUIAgent 2>/dev/null
open "$HOME/Downloads/Sum up" & sleep 8; shot sum-up-downloaded; killall CoreServicesUIAgent 2>/dev/null
xattr -r -d com.apple.quarantine "$app" "$HOME/Downloads/Sum up"
sleep 2
open "$app"; sleep 15; shot small-talk-open
running || { echo "NOT  Small talk does not run"; exit 1; }
before=$(pgrep -f 'Small talk.app/Contents/MacOS')
open "$app"; sleep 5
[ "$(pgrep -f 'Small talk.app/Contents/MacOS')" = "$before" ] || { echo "NOT  opened twice, it runs twice"; exit 1; }
killall Safari "Google Chrome" firefox 2>/dev/null; sleep 13
running && { echo "NOT  Small talk still runs without its page"; exit 1; }
echo "ok   Small talk opens the browser, and ends with it"
open "$HOME/Downloads/Sum up"; sleep 6; shot sum-up-open
exit 0
