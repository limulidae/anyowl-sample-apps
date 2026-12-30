#!/bin/sh
# What a person sees on a Mac: the page in their own browser, and before that the warning, since nobody signed what they downloaded.
set -u
mkdir -p pictures "$HOME/Downloads" "$HOME/Allowed"
shot() { screencapture -x -t jpg "pictures/mac-$1.jpg"; sips -Z 1400 "pictures/mac-$1.jpg" >/dev/null; }
which_() { pgrep -f "$HOME/Allowed/Small talk.app/Contents/MacOS"; }
for to in Allowed Downloads; do
  ditto -x -k dist/Small-talk-Mac.zip "$HOME/$to"
  ditto -x -k dist/Sum-up-Mac.zip "$HOME/$to"
done

# As if it had been allowed.
app="$HOME/Allowed/Small talk.app"
open "$app"; sleep 15; shot small-talk-open
before=$(which_) || { echo "NOT  Small talk does not run"; exit 1; }
open "$app"; sleep 5
[ "$(which_)" = "$before" ] || { echo "NOT  opened twice, it runs twice"; exit 1; }
killall Safari "Google Chrome" firefox 2>/dev/null; sleep 14
which_ && { echo "NOT  Small talk still runs without its page"; exit 1; }
echo "ok   Small talk opens the browser, and ends with it"
open "$HOME/Allowed/Sum up"; sleep 6; shot sum-up-open

# As it comes from the internet.
for one in "Small talk.app" "Sum up"; do
  xattr -r -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;" "$HOME/Downloads/$one"
  open "$HOME/Downloads/$one" & sleep 8
  shot "warning-$(echo "${one%.app}" | tr ' A-Z' '-a-z')"
done
exit 0
