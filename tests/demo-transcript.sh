#!/usr/bin/env bash
# Mencetak transkrip demo (perintah curl + respons nyata) untuk dokumentasi laporan.
# Pemakaian: bash tests/demo-transcript.sh > docs/transkrip-demo.txt   (jalankan pada server yang baru dihidupkan)
set -u
cd "$(dirname "$0")/.."
GW="${GATEWAY_URL:-http://127.0.0.1:8080}"

show() { # show "tampilan perintah" curl-args...
  local label="$1"; shift
  echo "\$ $label"
  local out; out=$(curl -s -w '\n%{http_code}' "$@")
  local code="${out##*$'\n'}"; local body="${out%$'\n'*}"
  [ -n "$body" ] && echo "$body" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.stringify(JSON.parse(s),null,2))}catch{console.log(s)}})'
  echo "HTTP $code"
  echo
}
field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(String(JSON.parse(s)[process.argv[1]]||"")))' "$1"; }

TOKEN=$(curl -s -X POST "$GW/auth/login" -H 'Content-Type: application/json' -d '{"username":"budi","password":"rahasia123"}' | field access_token)
EXPIRED=$(node tests/make-token.js --expired)

show "curl -X POST $GW/auth/login -d '{\"username\":\"budi\",\"password\":\"rahasia123\"}'" \
  -X POST "$GW/auth/login" -H 'Content-Type: application/json' -d '{"username":"budi","password":"rahasia123"}' | sed -E 's/("access_token": ")[^"]{12}[^"]*/\1eyJhbGciOiJIUzI1NiIs.../'

show "curl $GW/produk/P001" "$GW/produk/P001"

show "curl -X POST $GW/pesanan -H \"Authorization: Bearer \$TOKEN\" -d '{\"items\":[{\"produkId\":\"P001\",\"jumlah\":2},{\"produkId\":\"P002\",\"jumlah\":1}]}'" \
  -X POST "$GW/pesanan" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"items":[{"produkId":"P001","jumlah":2},{"produkId":"P002","jumlah":1}]}'

show "curl -X POST $GW/pembayaran -H \"Authorization: Bearer \$TOKEN\" -d '{\"pesananId\":\"O0001\",\"metode\":\"transfer_bank\"}'" \
  -X POST "$GW/pembayaran" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"pesananId":"O0001","metode":"transfer_bank"}'

show "curl -X PUT $GW/pembayaran/B0001/status -H \"Authorization: Bearer \$EXPIRED\" -d '{\"status\":\"berhasil\"}'" \
  -X PUT "$GW/pembayaran/B0001/status" -H "Authorization: Bearer $EXPIRED" -H 'Content-Type: application/json' -d '{"status":"berhasil"}'

show "curl $GW/pesanan/O0001   # tanpa header Authorization" "$GW/pesanan/O0001"

show "curl -X PUT $GW/pembayaran/B0001/status -H \"Authorization: Bearer \$TOKEN\" -d '{\"status\":\"berhasil\"}'" \
  -X PUT "$GW/pembayaran/B0001/status" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"status":"berhasil"}'

show "curl $GW/pesanan/O0001 -H \"Authorization: Bearer \$TOKEN\"" "$GW/pesanan/O0001" -H "Authorization: Bearer $TOKEN"
