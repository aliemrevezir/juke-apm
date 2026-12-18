#!/bin/bash
# Salt okunur: LoL Live Client API'yi yoklar, maç verisini fixtures/live/ altına kaydeder. Oyuna dokunmaz.
cd "$(dirname "$0")/.." || exit 1
mkdir -p fixtures/live
end=$(( $(date +%s) + ${1:-21600} ))
ingame=0; last=0; n=0
while [ "$(date +%s)" -lt "$end" ]; do
  ts=$(date +%H%M%S)
  code=$(curl -sk -o /tmp/lol-agd.json -w "%{http_code}" --max-time 2 https://127.0.0.1:2999/liveclientdata/allgamedata 2>/dev/null)
  if [ "$code" = "200" ]; then
    now=$(date +%s)
    if [ $ingame = 0 ]; then ingame=1; n=$((n+1)); cp /tmp/lol-agd.json "fixtures/live/g${n}-${ts}-start.json"; last=$now; echo "$ts game $n start"; 
    elif [ $((now-last)) -ge 120 ]; then cp /tmp/lol-agd.json "fixtures/live/g${n}-${ts}-mid.json"; last=$now; fi
    cp /tmp/lol-agd.json /tmp/lol-agd-last.json
  else
    if [ $ingame = 1 ]; then ingame=0; cp /tmp/lol-agd-last.json "fixtures/live/g${n}-${ts}-end.json"; echo "$ts game $n end"; fi
  fi
  sleep 5
done
