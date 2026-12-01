#!/usr/bin/env bash
set -euo pipefail
[[ "${NTK_TARGET_DATABASE_URL:-}" == postgresql://postgres:*@127.0.0.1:5432/chitieu ]] || {
  echo 'Use the isolated PostgreSQL CI service.'
  exit 1
}
umask 077
age_key="${RUNNER_TEMP:?}/ntk-fixture.agekey"

if [[ "${1:-}" == prepare ]]; then
  psql "$NTK_TARGET_DATABASE_URL" -Xq -v ON_ERROR_STOP=1 <<'SQL'
insert into app_users (id,email,name,"emailVerified","createdAt","updatedAt")
values('7196d73e-289d-4bdd-a1c0-8e0a6948f8c1','artifact@example.test','Artifact fixture',true,now(),now());
insert into categories(id,user_id,name,icon,color)
values('1e959c7a-a0de-4b2d-97dd-afca81318f21','7196d73e-289d-4bdd-a1c0-8e0a6948f8c1','Ăn uống','food','#000000');
insert into expenses(id,user_id,category_id,amount,date,timestamp,note)
values('6050fb01-8861-4a86-a066-2b414742b3fe','7196d73e-289d-4bdd-a1c0-8e0a6948f8c1','1e959c7a-a0de-4b2d-97dd-afca81318f21',45000,current_date,1,'Chi phí thử');
create role ntk_fixture_backup login password 'ntk-artifact-test-only';
grant ntk_backup to ntk_fixture_backup;
SQL
  age-keygen -o "$age_key" 2>/dev/null
  export NTK_BACKUP_AGE_RECIPIENT="$(age-keygen -y "$age_key")"
  export NTK_BACKUP_DATABASE_URL="postgresql://ntk_fixture_backup:ntk-artifact-test-only@127.0.0.1:5432/chitieu"
  export NTK_BACKUP_OUTPUT_DIR="$RUNNER_TEMP/ntk-backup-fixture"
  node scripts/neon/backup.mjs --local-test
elif [[ "${1:-}" == restore ]]; then
  trap 'rm -f "$age_key"' EXIT
  readback="$RUNNER_TEMP/ntk-artifact-fixture"
  cmp "$RUNNER_TEMP/ntk-backup-fixture/SHA256SUMS" "$readback/SHA256SUMS"
  (
    cd "$readback"
    sha256sum --check --strict SHA256SUMS
  )
  psql "$NTK_TARGET_DATABASE_URL" -Xq -v ON_ERROR_STOP=1 -c 'create database chitieu_restore_artifact'
  export NTK_RESTORE_DATABASE_URL="${NTK_TARGET_DATABASE_URL%/*}/chitieu_restore_artifact"
  NTK_TARGET_DATABASE_URL="$NTK_RESTORE_DATABASE_URL" node --import tsx scripts/neon/setup.ts
  read -r digest _ < "$readback/SHA256SUMS"
  node --import tsx scripts/neon/restore.ts "$readback/chitieu-ntk.dump.age" "$digest" "$age_key"
  actual="$(psql "$NTK_RESTORE_DATABASE_URL" -XAt -v ON_ERROR_STOP=1 -c 'select count(*), sum(amount) from expenses')"
  [[ "$actual" == '1|45000' ]]
  echo 'Restored the downloaded encrypted artifact and verified the expected expense total.'
else
  echo 'Choose prepare or restore.'
  exit 1
fi
