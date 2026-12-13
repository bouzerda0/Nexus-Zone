#!/usr/bin/env bash
set -euo pipefail

if [ ! -f "scripts/sync-map.ts" ]; then
  echo "❌ خاصك تطلق هاد السكريبت من وسط مجلد Nexus-Zone."
  exit 1
fi

echo "🔍 المتغيرات والروابط اللي كاينة فـ scripts/sync-map.ts:"
grep -nE "process\.env|localhost|api/map/sync" scripts/sync-map.ts || true
echo ""

DETECTED_URL_VAR=$(grep -oE 'process\.env\.[A-Z0-9_]*(URL|TARGET|ENDPOINT|HOST|API|BASE|SERVER)[A-Z0-9_]*' scripts/sync-map.ts \
  | sed 's/process\.env\.//' \
  | grep -vE '^(DATABASE_URL|DIRECT_URL|POSTGRES_URL|VITE_|ZONE01_)' \
  | head -n1 || true)
DETECTED_URL_VAR=${DETECTED_URL_VAR:-MAP_SYNC_URL}

if grep -qE "localhost:[0-9]+/api/map/sync" scripts/sync-map.ts; then
  DEFAULT_URL_VAL="https://nexus-zone.fly.dev/api/map/sync"
else
  DEFAULT_URL_VAL="https://nexus-zone.fly.dev"
fi

read -rp "سمية متغير الرابط [${DETECTED_URL_VAR}]: " URL_VAR
URL_VAR=${URL_VAR:-$DETECTED_URL_VAR}

read -rp "رابط السيرفر [${DEFAULT_URL_VAL}]: " URL_VAL
URL_VAL=${URL_VAL:-$DEFAULT_URL_VAL}

read -rp "اللوغين ديال profile.zone01oujda.ma (خليه خاوي إلى ديجا فـ .env): " Z_USER
read -rsp "المودباس ديال profile.zone01oujda.ma (خليه خاوي إلى ديجا فـ .env): " Z_PASS
echo ""
read -rsp "نفس السيكريت اللي حطيتي فـ Fly (MAP_SYNC_SECRET): " M_SECRET
echo ""

touch .env
upsert_env() {
  local key="$1"
  local val="$2"
  local tmp
  tmp=$(mktemp)
  grep -v "^${key}=" .env > "$tmp" || true
  printf '%s=%s\n' "$key" "$val" >> "$tmp"
  mv "$tmp" .env
}

upsert_env "ZONE01_SYNC_MODE" "playwright"
upsert_env "$URL_VAR" "$URL_VAL"
[ -n "$Z_USER" ] && upsert_env "ZONE01_PROFILE_USERNAME" "$Z_USER"
[ -n "$Z_PASS" ] && upsert_env "ZONE01_PROFILE_PASSWORD" "$Z_PASS"
[ -n "$M_SECRET" ] && upsert_env "MAP_SYNC_SECRET" "$M_SECRET"

echo "✅ تـحفظات الإعدادات فـ .env. دابا غادي يبدا الـ sync..."
npm run map:sync -- --playwright
