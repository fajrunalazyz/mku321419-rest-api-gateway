#!/usr/bin/env bash
# Integration test: 8 skenario wajib + skenario tambahan, semuanya melalui API Gateway.
# Prasyarat: `npm start` sudah berjalan. Pemakaian: bash tests/run-integration.sh
set -u
cd "$(dirname "$0")/.."

GW="${GATEWAY_URL:-http://127.0.0.1:8080}"
OUT="tests/results"
mkdir -p "$OUT"
TSV="$OUT/hasil.tsv"
: > "$TSV"

STATUS=""; BODY=""; TRACE=""
PASS=0; FAIL=0

# req METHOD PATH [TOKEN] [JSON_BODY]  -> mengisi STATUS, BODY, TRACE
req() {
  local method="$1" path="$2" token="${3:-}" data="${4:-}"
  local args=(-s -o "$OUT/.body" -D "$OUT/.head" -w '%{http_code}' -X "$method" "$GW$path")
  [ -n "$token" ] && args+=(-H "Authorization: Bearer $token")
  [ -n "$data" ] && args+=(-H 'Content-Type: application/json' -d "$data")
  STATUS=$(curl "${args[@]}")
  BODY=$(cat "$OUT/.body")
  TRACE=$(grep -i '^x-trace-id:' "$OUT/.head" | awk '{print $2}' | tr -d '\r')
}

# jget JSON_STRING FIELD  -> nilai field tingkat atas
jget() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const v=JSON.parse(s)[process.argv[1]];process.stdout.write(v===undefined?"":String(v))}catch{}})' "$2" <<<"$1"; }

# check NO SKENARIO LAYANAN EKSPEKTASI
check() {
  local no="$1" skenario="$2" layanan="$3" expect="$4" ok="GAGAL"
  if [ "$STATUS" = "$expect" ]; then ok="LULUS"; PASS=$((PASS+1)); else FAIL=$((FAIL+1)); fi
  printf '%-3s %-58s %-24s harapan %s  dapat %s  %s\n' "$no" "$skenario" "$layanan" "$expect" "$STATUS" "$ok"
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$no" "$skenario" "$layanan" "$expect" "$STATUS" "$ok" "$TRACE" "$(echo "$BODY" | tr '\t\n' '  ' | cut -c1-220)" >> "$TSV"
}

echo "Gateway: $GW"
echo "------------------------------------------------------------------------------------------------------------------"
echo "SKENARIO WAJIB (8)"

# Token valid untuk pengguna budi, diperoleh lewat gateway.
req POST /auth/login "" '{"username":"budi","password":"rahasia123"}'
TOKEN=$(jget "$BODY" access_token)
[ -z "$TOKEN" ] && { echo "Gagal login, hentikan."; exit 2; }
EXPIRED=$(node tests/make-token.js --expired)

# 1
req GET /produk
check 1 "GET /produk melalui gateway" "Katalog Produk" 200

# 2
req POST /produk "" '{"nama":"Headset Gaming","harga":320000,"stok":15,"kategori":"audio"}'
check 2 "POST /produk dengan data valid" "Katalog Produk" 201

# 3
req GET /produk/TIDAK-ADA
check 3 "GET /produk/{id} dengan id tidak ada" "Katalog Produk" 404

# 4
req POST /pesanan "$TOKEN" '{"items":[{"produkId":"P001","jumlah":2},{"produkId":"P002","jumlah":1}]}'
check 4 "POST /pesanan dengan token JWT valid" "Pesanan dan Katalog Produk" 201
PESANAN_ID=$(jget "$BODY" id)
TRACE_PESANAN="$TRACE"

# 5
req GET /pesanan/O9999 "$TOKEN"
check 5 "GET /pesanan/{id} dengan id tidak ada" "Pesanan" 404

# 6
req POST /pembayaran "$TOKEN" "{\"pesananId\":\"$PESANAN_ID\",\"metode\":\"transfer_bank\"}"
check 6 "POST /pembayaran dengan token JWT valid" "Pembayaran dan Pesanan" 201
BAYAR_ID=$(jget "$BODY" id)

# 7
req PUT "/pembayaran/$BAYAR_ID/status" "$EXPIRED" '{"status":"berhasil"}'
check 7 "PUT /pembayaran/{id}/status dengan token JWT kedaluwarsa" "Pembayaran" 401
ERR7=$(jget "$BODY" error)

# 8
req GET "/pesanan/$PESANAN_ID"
check 8 "GET /pesanan/{id} tanpa token JWT" "Pesanan" 401
ERR8=$(jget "$BODY" error)

echo "------------------------------------------------------------------------------------------------------------------"
echo "SKENARIO TAMBAHAN"

req GET /produk/P001
STOK_SEBELUM=$(jget "$BODY" stok)

req PUT "/pembayaran/$BAYAR_ID/status" "$TOKEN" '{"status":"berhasil"}'
check A1 "PUT /pembayaran/{id}/status dengan token valid (alur penuh)" "Pembayaran, Pesanan, Katalog" 200
TRACE_FULL="$TRACE"

req GET "/pesanan/$PESANAN_ID" "$TOKEN"
check A2 "Status pesanan menjadi dibayar setelah pembayaran berhasil" "Pesanan" 200
STATUS_PESANAN=$(jget "$BODY" status)

req GET /produk/P001
check A3 "Stok P001 berkurang 2 setelah pesanan dibayar" "Katalog Produk" 200
STOK=$(jget "$BODY" stok)

req GET "/pembayaran/$BAYAR_ID" "$(node tests/make-token.js --bad-signature)"
check A4 "Token dengan tanda tangan salah ditolak" "Pembayaran" 401
ERR_A4=$(jget "$BODY" error)

req GET "/pembayaran/$BAYAR_ID" "$(node tests/make-token.js --alg-none)"
check A5 "Token alg=none ditolak" "Pembayaran" 401

req POST /auth/login "" '{"username":"budi","password":"salah"}'
check A6 "Login dengan password salah" "Gateway" 401

req POST /pesanan "$TOKEN" '{"items":[]}'
check A7 "POST /pesanan dengan items kosong" "Pesanan" 400

req POST /pesanan "$TOKEN" '{"items":[{"produkId":"P003","jumlah":999}]}'
check A8 "POST /pesanan melebihi stok" "Pesanan dan Katalog Produk" 409

req GET /tidak-ada
check A9 "Rute yang tidak terdaftar di gateway" "Gateway" 404

echo "------------------------------------------------------------------------------------------------------------------"
echo "Pemeriksaan isi respons:"
chk() { if [ "$2" = "$3" ]; then echo "  OK    $1 = $2"; else echo "  GAGAL $1: harapan '$3', dapat '$2'"; FAIL=$((FAIL+1)); fi; }
chk "skenario 7 kode galat" "$ERR7" "token_expired"
chk "skenario 8 kode galat" "$ERR8" "token_missing"
chk "tanda tangan salah kode galat" "$ERR_A4" "token_invalid"
chk "status pesanan setelah dibayar" "$STATUS_PESANAN" "dibayar"
chk "stok P001 setelah dibayar (sebelum $STOK_SEBELUM, dikurangi 2)" "$STOK" "$((STOK_SEBELUM - 2))"

echo "------------------------------------------------------------------------------------------------------------------"
echo "Trace POST /pesanan          : $TRACE_PESANAN"
echo "Trace PUT /pembayaran/status : $TRACE_FULL   (gateway -> pembayaran -> pesanan -> katalog)"
echo "Dasbor                       : $GW/dashboard"
echo "HASIL: $PASS lulus, $FAIL gagal"
printf '%s\n' "$TRACE_PESANAN" > "$OUT/trace-pesanan.txt"
printf '%s\n' "$TRACE_FULL" > "$OUT/trace-pembayaran.txt"
rm -f "$OUT/.body" "$OUT/.head"
[ "$FAIL" -eq 0 ]
