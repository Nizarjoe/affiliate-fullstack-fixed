#!/bin/bash
B=https://affiliate-fullstack-fixed.nizarjoe.workers.dev
T=$(curl -s -m 30 -X POST $B/api/login -H "Content-Type: application/json" -d '{"username":"tester3","password":"test12345"}' | python3 -c "import json,sys; print(json.load(sys.stdin).get('token',''))")
AUTH="Authorization: Bearer $T"
echo "token: ${T:0:10}"
curl -s -m 30 -X POST -H "$AUTH" -H "Content-Type: application/json" $B/api/generate -d '{}' -o /tmp/f2.json -w 'FIX1-gen-tanpa-productId(400):%{http_code} '; head -c 80 /tmp/f2.json; echo
curl -s -m 30 -X POST -H "$AUTH" -H "Content-Type: application/json" $B/api/generate -d '{"productId":1}' -o /tmp/f3.json -w 'generate-ok:%{http_code} '; head -c 130 /tmp/f3.json; echo
curl -s -m 30 -X DELETE -H "$AUTH" $B/api/products/999 -o /tmp/f4.json -w 'FIX2-hapus-tak-ada(404):%{http_code} '; head -c 60 /tmp/f4.json; echo
curl -s -m 30 -X POST -H "$AUTH" -H "Content-Type: application/json" $B/api/products/bulk -d '{"items":[{"name":"Bulk A","platform":"Shopee","price":10000,"commission":5},{"name":"Hijab Voal","platform":"Shopee","price":1},{"name":""}]}' -o /tmp/f7.json -w 'bulk(import+skip+fail):%{http_code} '; head -c 80 /tmp/f7.json; echo
curl -s -m 30 -X POST -H "$AUTH" -H "Content-Type: application/json" $B/api/posts -d '{"productId":1,"platform":"telegram","text":"tes"}' -o /tmp/f8.json -w 'post:%{http_code} '; head -c 60 /tmp/f8.json; echo
curl -s -m 30 -X PATCH -H "$AUTH" -H "Content-Type: application/json" $B/api/posts/999 -d '{"status":"x"}' -o /tmp/f9.json -w 'FIX2-patch-post-404:%{http_code} '; head -c 60 /tmp/f9.json; echo
curl -s -m 30 -H "$AUTH" $B/api/stats -w '\nstats-akhir:%{http_code}\n'
