#!/usr/bin/env bash
# Todas las suites, en paralelo. Salida 0 solo si pasan todas.
#   tools/todos.sh            contra este repo
#   tools/todos.sh torta      solo las que contengan «torta»
cd "$(dirname "$0")/.." || exit 2
D=$(mktemp -d)
for t in tools/*-test.js tools/layout-harness.js; do
  n=$(basename "$t" .js)
  [[ -n "$1" && "$n" != *"$1"* ]] && continue
  a=index.html; [[ $n == auth-test || $n == backend-test ]] && a=server/apps_script.gs
  ( node "$t" "$a" > "$D/$n.log" 2>&1; echo $? > "$D/$n.rc" ) &
  # También en el motor de iPhone: recarga y navega con otros tiempos.
  [[ $n == confianza-test ]] && ( node "$t" "$a" --webkit > "$D/$n-webkit.log" 2>&1; echo $? > "$D/$n-webkit.rc" ) &
done
wait
malas=0
for f in "$D"/*.rc; do
  n=$(basename "$f" .rc)
  if [[ $(cat "$f") == 0 ]]; then echo "ok     $n  $(grep -oE '[0-9]+/[0-9]+ pasaron' "$D/$n.log" | tail -1)"
  else malas=$((malas+1)); echo "FALLA  $n"; grep -vE '^ *✅' "$D/$n.log" | cut -c1-300 | tail -25; fi
done
echo; [[ $malas == 0 ]] && echo "Todas las suites en verde." || { echo "$malas con fallas."; exit 1; }
