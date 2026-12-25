#!/bin/sh
# Inkweld's Docker entrypoint. It lets an install set up before 1.0.0-beta.5
# keep starting after an upgrade, when the image began to run with the
# production checks.
#
# The server needs a key of its own, DATABASE_KEY or SESSION_SECRET, to sign
# sessions and encrypt stored settings, and refuses to start without one.
# When neither is set, generate a key the first time and keep it in the data
# volume, next to the database it protects: the container then starts on its
# own and keeps the same key across restarts and upgrades. A server that ran
# without a key before signs everyone out once; its stored settings move to
# the new key automatically.
set -eu

if [ -z "${DATABASE_KEY:-}" ] && [ -z "${SESSION_SECRET:-}" ]; then
  key_file="${INKWELD_KEY_FILE:-/data/.inkweld-key}"
  if [ ! -s "$key_file" ]; then
    umask 077
    if ! head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' >"$key_file.tmp" ||
      ! mv "$key_file.tmp" "$key_file"; then
      echo "Inkweld: no DATABASE_KEY or SESSION_SECRET is set, and $key_file could not be written. Mount a writable /data volume, or set DATABASE_KEY (openssl rand -hex 32)." >&2
      exit 1
    fi
    echo "Inkweld: no DATABASE_KEY or SESSION_SECRET is set, so a key was generated in $key_file. Keep the /data volume, or set DATABASE_KEY yourself." >&2
  fi
  DATABASE_KEY="$(cat "$key_file")"
  export DATABASE_KEY
fi

# Texts, pictures and published files are kept in DATA_PATH, the accounts in
# DB_PATH. Both have to be in a volume: anything else the server writes is
# deleted together with this container, by the next update or changed setting.
# .env.example used to set DATA_PATH=./data, which is for development, so the
# image's own path replaces a relative one outside a volume. With any other
# path outside a volume the server does not start.
path_in_volume() { # name, value, the image's own path
  dir="$(realpath -m "$2")"
  while [ "$dir" != /data ] && [ "$dir" != / ] && ! mountpoint -q "$dir"; do
    dir="$(dirname "$dir")"
  done
  if [ "$dir" != / ]; then
    printf '%s\n' "$2"
    return
  fi
  problem="Inkweld: $1=$2 is not in a volume, so the next update would delete what is stored there."
  help="If projects or accounts are missing since an update, see https://inkweld.org/docs/installation/docker#projects-are-empty-after-an-update"
  case "$2" in
    /*)
      echo "$problem Remove $1 to use $3, or mount a volume at that path. $help" >&2
      exit 1
      ;;
  esac
  echo "$problem Using $3 instead; remove $1 from your .env file. $help" >&2
  echo "$3"
}
DATA_PATH="$(path_in_volume DATA_PATH "${DATA_PATH:-./data}" /data/yjs)"
export DATA_PATH
if [ -n "${DB_PATH:-}" ]; then
  DB_PATH="$(path_in_volume DB_PATH "$DB_PATH" /data/sqlite.db)"
  export DB_PATH
fi

# The passkey RP ID is required in production. Without one, earlier images
# used the host name of the first ALLOWED_ORIGINS entry (or localhost);
# `localhost` tells the server to keep doing that (resolveRpId in
# utils/webauthn-utils.ts), so passkeys registered before keep working.
if [ -z "${WEBAUTHN_RP_ID:-}" ]; then
  echo "Inkweld: WEBAUTHN_RP_ID is not set, so passkeys use the host name of the first ALLOWED_ORIGINS entry. Set WEBAUTHN_RP_ID before anyone registers a passkey; it cannot be changed afterwards." >&2
  WEBAUTHN_RP_ID=localhost
  export WEBAUTHN_RP_ID
fi

# Run the image's command (the server, unless `docker run` names another).
if [ "$#" -eq 0 ]; then
  set -- ./inkweld-server
fi
exec "$@"
