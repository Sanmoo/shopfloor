#!/bin/sh
# Runs a command with its temporary files in memory. The tests ask for thousands of `fsync`, and on a slow disk each one waits.
# A `TMPDIR` that is already there stays. Without `/dev/shm`, without 2 GB free in it, or if nothing may run from it, nothing changes.
if [ -z "$TMPDIR" ] && probe=$(mktemp /dev/shm/factory.XXXXXX 2> /dev/null); then
  free=$(df -Pk /dev/shm | awk 'NR == 2 { print $4 }')
  printf '#!/bin/sh\n' > "$probe" && chmod 700 "$probe"
  if "$probe" 2> /dev/null && [ "$free" -gt 2000000 ]; then export TMPDIR=/dev/shm; fi
  rm -f "$probe"
fi
exec "$@"
