#!/bin/sh
# Plays the cases of AnyOwl's protocol against Small talk as a website, in each language: sh test/sites.sh, or sh test/sites.sh php go
# ANYOWL is a clone of AnyOwl's repository.
set -e
export ANYOWL_HOME="$(mktemp -d)" ANYOWL_NO_BROWSER=1
exe="$ANYOWL_HOME/anyowl.exe"
go build -C "${ANYOWL:-../AnyOwl}" -o "$exe" .
wanted=" $* "
failed=0

site() {
  name=$1 port=$2; shift 2
  case "$wanted" in "  " | *" $name "*) ;; *) return 0 ;; esac
  echo "== $name"
  (cd "small-talk-site/$name" && PORT=$port exec "$@") & pid=$!
  for _ in $(seq 300); do curl -s -o /dev/null "http://127.0.0.1:$port/api/me" && break; sleep 0.2; done
  curl -sf "http://127.0.0.1:$port/" | grep -q "<title>Small talk" || { echo "NOT  its page is not there"; failed=1; }
  node test/no.mjs $port || failed=1
  # The AnyOwl that people have may be one whose package does not know this yet.
  [ "$name" = node ] && ! grep -q soon "${ANYOWL:-../AnyOwl}/clients/js/answer.js" || node test/soon.mjs $port || failed=1
  code=$(curl -s -X POST "http://127.0.0.1:$port/api/link" | sed 's/.*"code" *: *"\([A-Z0-9]*\)".*/\1/')
  "$exe" check-site "http://127.0.0.1:$port/owl" "$code" --ask "exec curl -sN -X POST http://127.0.0.1:$port/api/ask -d '{\"id\":\"q'\$\$'\",\"text\":\"Count\"}'" || failed=1
  kill $pid 2>/dev/null || true
  wait $pid 2>/dev/null || true
  rm -f small-talk-site/"$name"/links.json small-talk-site/"$name"/tokens.*
}

site node 7789 node server.js
(cd small-talk-site/go && go build -o "$ANYOWL_HOME/go-site.exe" .)
site go 7790 "$ANYOWL_HOME/go-site.exe"
site php 7791 php server.php
site java 7792 java Server.java
site python 7794 python3 server.py
site csharp 7793 env UseSharedCompilation=false DOTNET_NOLOGO=1 dotnet run
exit $failed
