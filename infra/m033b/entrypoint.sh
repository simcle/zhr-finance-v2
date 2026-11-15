#!/bin/bash
set -euo pipefail
# This entrypoint never initializes a replica set, creates a user, or runs tests.
# It runs only in the separately named test container after future authorization.
install -d -m 0700 -o mongodb -g mongodb /run/m033b
install -m 0400 -o mongodb -g mongodb /run/secrets/repl_key /run/m033b/keyfile
chown mongodb:mongodb /data/db /data/configdb
exec gosu mongodb mongod \
  --dbpath /data/db \
  --port 27019 \
  --bind_ip_all \
  --replSet zhr_m033b_test_rs \
  --auth \
  --keyFile /run/m033b/keyfile \
  --setParameter disableSplitHorizonIPCheck=true
