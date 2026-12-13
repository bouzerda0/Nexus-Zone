#!/usr/bin/env bash
set -euo pipefail

if ! node -e "require.resolve('playwright')" >/dev/null 2>&1; then
  echo "⏳ كنتبت Playwright و Chromium..."
  npm i --no-save playwright@1.49.0
  npx playwright install chromium
fi

SECRET=$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")
echo "🔐 كنقاد سيكريت جديدة فـ Fly.io..."
fly secrets set "MAP_SYNC_SECRET=$SECRET" ENABLE_BUILTIN_SYNC=false -a nexus-zone

read -rp "كتب اللوغين الحقيقي ديالك (profile.zone01oujda.ma): " Z_USER
read -rsp "كتب المودباس الحقيقي ديالك (ما كيبانش فالكتابة): " Z_PASS
echo ""

if [ -z "$Z_USER" ] || [ -z "$Z_PASS" ]; then
  echo "❌ ما تخليهمش خاويين، خاصك تكتب اللوغين والمودباس الحقيقيين."
  exit 1
fi

touch .env
grep -vE '^(NEXUS_SYNC_URL|ZONE01_SYNC_MODE|ZONE01_PROFILE_USERNAME|ZONE01_PROFILE_PASSWORD|MAP_SYNC_SECRET)=' .env > .env.tmp || true
{
  printf 'NEXUS_SYNC_URL=https://nexus-zone.fly.dev/api/map/sync\n'
  printf 'ZONE01_SYNC_MODE=playwright\n'
  printf 'ZONE01_PROFILE_USERNAME=%s\n' "$Z_USER"
  printf 'ZONE01_PROFILE_PASSWORD=%s\n' "$Z_PASS"
  printf 'MAP_SYNC_SECRET=%s\n' "$SECRET"
} >> .env.tmp
mv .env.tmp .env

echo "✅ كلشي مقاد! دابا غادي يبدا الـ sync..."
npm run map:sync -- --playwright
