#!/usr/bin/env bash
set -euo pipefail
if ! pg_dump --version | grep -Eq '^pg_dump \(PostgreSQL\) 17\.'; then
  curl --fail --silent --show-error https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /tmp/postgresql-archive.asc
  sudo install -m 0644 /tmp/postgresql-archive.asc /usr/share/keyrings/postgresql-archive.asc
  . /etc/os-release
  printf 'deb [signed-by=/usr/share/keyrings/postgresql-archive.asc] https://apt.postgresql.org/pub/repos/apt %s-pgdg main\n' "$VERSION_CODENAME" |
    sudo tee /etc/apt/sources.list.d/chitieu-postgresql.list >/dev/null
fi
sudo apt-get update
sudo apt-get install -y postgresql-client-17 age
