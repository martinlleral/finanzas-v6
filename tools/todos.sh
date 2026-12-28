#!/usr/bin/env bash
# Todas las suites, en paralelo. Salida 0 solo si pasan todas.
#   tools/todos.sh            contra este repo
#   tools/todos.sh torta      solo las que contengan «torta»
#   A_LA_VEZ=2 tools/todos.sh de a dos: con 4 núcleos, todas juntas dejan a
#                             WebKit sin dibujar y fallan pruebas sanas
cd "$(dirname "$0")/.." || exit 2
D=$(mktemp -d)
for t in tools/*-test.js tools/layout-harness.js; do
  n=$(basename "$t" .js)
  [[ -n "$1" && "$n" != *"$1"* ]] && continue
  a=index.html; [[ $n == auth-test || $n == backend-test ]] && a=server/apps_script.gs
  echo "$n $t $a"; touch "$D/$n.va"
  # También en el motor de iPhone: recarga y navega con otros tiempos.
  [[ $n == confianza-test ]] && { echo "$n-webkit $t $a --webkit"; touch "$D/$n-webkit.va"; }
done | D="$D" xargs -L 1 -P "${A_LA_VEZ:-20}" bash -c 'n=$1; shift; node "$@" > "$D/$n.log" 2>&1; echo $? > "$D/$n.rc"' _
malas=0
for f in "$D"/*.va; do   # las que tenían que correr: sin resultado es una falla
  n=$(basename "$f" .va)
  if [[ $(cat "$D/$n.rc" 2>/dev/null) == 0 ]]; then echo "ok     $n  $(grep -oE '[0-9]+/[0-9]+ pasaron' "$D/$n.log" | tail -1)"; grep '↻' "$D/$n.log"
  else malas=$((malas+1)); echo "FALLA  $n"; grep -vE '^ *✅' "$D/$n.log" | cut -c1-300 | tail -25; fi
done
echo; [[ $malas == 0 ]] && echo "Todas las suites en verde." || { echo "$malas con fallas."; exit 1; }
