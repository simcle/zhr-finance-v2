#!/bin/bash
set -euo pipefail
# Only starts authenticated mongod. No replica/user/database bootstrap.
: "${M033B_REPLICA_SET:?validated replica-set name required}"
[[ "$M033B_REPLICA_SET" =~ ^zhr_m033b_rs_[a-f0-9]{32}$ ]] || exit 1
install -d -m 0700 -o mongodb -g mongodb /run/m033b
install -m 0400 -o mongodb -g mongodb /run/secrets/replica_key /run/m033b/keyfile
exec gosu mongodb mongod --dbpath /data/db --port 27017 --bind_ip_all \
    --replSet "$M033B_REPLICA_SET" --auth --keyFile /run/m033b/keyfile
