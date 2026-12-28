#!/usr/bin/env python3
"""Mutantes del conector: cada uno rompe UNA cosa a propósito y se corre contra
las suites que tocan la sincronización. Un mutante que ninguna suite agarra es
un hueco de cobertura: lo que rompe no está probado.

Nació en la fase 1 de «Entrar con Google» (06/12/2026): con las suites de
entonces se atrapaban 6 de 16. Después de la revisión adversarial se sumaron
los que sacan el token o cambian el Content-Type (la forma de los pedidos).

El control (`control-sin-cambio`) no rompe nada y corre SIEMPRE primero. Si
alguna suite falla con el control, la corrida no vale (falta playwright, el
index.html no carga, una suite está rota) y el arnés se detiene con salida 2:
si siguiera, cada mutante saldría «atrapado» y el resumen diría que la
cobertura está completa sin haber medido nada. El control no entra en la cuenta.

Salida: 0 si todos quedaron atrapados; 1 si alguno quedó vivo o dio ERROR;
2 si el control falló.

Uso (desde la raíz del repo; necesita `npm i -g playwright`):
    python3 tools/mutantes-conector.py              # todos (~45 min)
    python3 tools/mutantes-conector.py agregar-sin-uid leer-sin-aviso

Si se cambia el texto del conector, un mutante cuyo texto ya no aparece sale
como ERROR: hay que actualizar su par (viejo, nuevo), no borrarlo.
"""
import json, subprocess, sys, pathlib, tempfile

WT = pathlib.Path(__file__).resolve().parent.parent
OUT = pathlib.Path(tempfile.mkdtemp(prefix='mutantes-conector-'))
SRC = (WT / 'index.html').read_text(encoding='utf-8')

M = {
  # control: la copia sin romper nada tiene que pasar todo (si no, el arnés miente)
  'control-sin-cambio': (
    "clavePlanilla() { return url; },",
    "clavePlanilla() { return url; },"),
  # agregar
  'agregar-confirma-todo': (
    "return [...(data.writtenUids || []), ...(data.skipped || [])];",
    "return txs.map(t => t && t._uid).filter(Boolean);"),
  'agregar-solo-la-primera': (
    "const payload = txs.length >= 2",
    "const payload = false"),
  'agregar-sin-uid': (
    "? { action: 'addTransactions', token, txs: txs.map(_toWire) }\n                        : Object.assign({ action: 'addTransaction', token }, _toWire(txs[0]));",
    "? { action: 'addTransactions', token, txs: txs.map(t => ({ ..._toWire(t), uid: '' })) }\n                        : Object.assign({ action: 'addTransaction', token }, _toWire(txs[0]), { uid: '' });"),
  'servidor-viejo-no-confia': (
    "return txs.map(t => t && t._uid).filter(Boolean);   // servidor viejo",
    "return [];   // servidor viejo"),
  'drenado-confirma-sin-mirar': (
    "return item.txs.every(t => !t._uid || ok.has(t._uid));",
    "return true;"),
  # leer
  'leer-pierde-configs': (
    "if (r && r.t === CONFIG_MARKER) configs.push(r);",
    "if (r && r.t === CONFIG_MARKER) {}"),
  'leer-sin-aviso': (
    "return { status: 'transient', error, aviso };",
    "return { status: 'transient', error };"),
  'leer-red-caida-como-planilla-vacia': (
    "} catch (e) {\n                        return { status: 'transient', error: String(e) };\n                    }",
    "} catch (e) {\n                        return { status: 'ok', movimientos: [], configs: [], leidoA: Date.now() };\n                    }"),
  'leer-error-del-server-como-vacia': (
    "return { status: 'transient', error, aviso };",
    "return { status: 'ok', movimientos: [], configs: [], leidoA: Date.now() };"),
  # borrar / editar
  'borrar-sin-uid': (
    "uid: ref.uid || ''   // exacto; la firma queda de fallback legacy",
    "uid: ''"),
  'borrar-encontradas-siempre-1': (
    "encontradas: r.data ? r.data.deleted : undefined",
    "encontradas: 1"),
  'editar-sin-cambios': (
    "changes: cambios,",
    "changes: {},"),
  'editar-sin-uid': (
    "changes: cambios,\n                        uid: ref.uid || ''",
    "changes: cambios,\n                        uid: ''"),
  'editar-encontradas-siempre-1': (
    "encontradas: r.data ? r.data.updated : undefined",
    "encontradas: 1"),
  # config
  'config-todo-como-schema': (
    "category: kind, // 'schema' o 'aliases'",
    "category: 'schema',"),
  'clave-planilla-unica': (
    "clavePlanilla() { return url; },",
    "clavePlanilla() { return ''; },"),
  # la forma de los pedidos: el servidor publicado no cambia con la app
  'leer-sin-token': (
    "const conToken = token ? `&token=${encodeURIComponent(token)}` : '';",
    "const conToken = '';"),
  'agregar-sin-token': (
    "Object.assign({ action: 'addTransaction', token }, _toWire(txs[0]));",
    "Object.assign({ action: 'addTransaction' }, _toWire(txs[0]));"),
  'agregar-lote-sin-token': (
    "? { action: 'addTransactions', token, txs: txs.map(_toWire) }",
    "? { action: 'addTransactions', txs: txs.map(_toWire) }"),
  'borrar-sin-token': (
    "action: 'deleteTransaction',\n                        token,",
    "action: 'deleteTransaction',"),
  'editar-sin-token': (
    "action: 'updateTransaction',\n                        token,",
    "action: 'updateTransaction',"),
  'config-sin-token': (
    "return apiPost(url, {\n                        action: 'addTransaction',\n                        token,",
    "return apiPost(url, {\n                        action: 'addTransaction',"),
  'post-como-json': (
    "headers: { 'Content-Type': 'text/plain;charset=utf-8' },",
    "headers: { 'Content-Type': 'application/json' },"),
  # 🩺
  'diag-lectura-sin-token': (
    "const qs = token ? '&token=' + encodeURIComponent(token) : '';",
    "const qs = '';"),
  'diag-escritura-sin-token': (
    "action: 'addTransaction', token: token, uid: uid, origen: DEVICE_NAME,",
    "action: 'addTransaction', uid: uid, origen: DEVICE_NAME,"),
  'diag-confirma-siempre': (
    "P('  ¿confirma el uid?: ' + (confirmadosDe([{ _uid: uid }], r1.data).includes(uid)",
    "P('  ¿confirma el uid?: ' + (true"),
  'diag-sin-describir': (
    "describir() {\n                    return _lineasConfigAppsScript(url, token);",
    "describir() {\n                    return [];"),
}

SUITES = ['sync-test', 'hogar-test', 'diag-test', 'smoke-test']

def correr(suite, html):
    r = subprocess.run(['node', f'tools/{suite}.js', str(html)], cwd=WT,
                       capture_output=True, text=True, timeout=600)
    out = r.stdout + r.stderr
    if suite == 'smoke-test':
        try:
            o = json.loads(r.stdout)
            malos = [f'{k}.{c}' for k in ('flujo', 'unit') for c, v in o[k].items() if v is False]
            if o['flujo'].get('txsAgregadasConDobleTap') != 1: malos.append('dobleTap')
            if o['errores']: malos.append(f"errores:{len(o['errores'])}")
            return (not malos), ('ok' if not malos else 'FALLA ' + ' '.join(malos))
        except Exception as e:
            return False, 'FALLA (no corre: ' + out.strip().splitlines()[-1][:80] + ')'
    linea = [l for l in out.splitlines() if 'pasaron' in l]
    res = linea[-1].strip() if linea else 'sin resumen: ' + (out.strip().splitlines() or ['?'])[-1][:80]
    ok = r.returncode == 0 and bool(linea) and res.split('/')[0] == res.split('/')[1].split()[0]
    return ok, res

CONTROL = 'control-sin-cambio'
desconocidos = [n for n in sys.argv[1:] if n not in M]
if desconocidos:
    sys.exit(f'no existen: {desconocidos}')
mutantes = [n for n in (sys.argv[1:] or list(M)) if n != CONTROL]

def probar(n):
    viejo, nuevo = M[n]
    c = SRC.count(viejo)
    if c != 1:
        print(n, 'ERROR: el texto a mutar aparece', c, 'veces', flush=True)
        return {'error': f'el texto a mutar aparece {c} veces'}
    html = OUT / f'{n}.html'
    html.write_text(SRC.replace(viejo, nuevo), encoding='utf-8')
    r = {}
    for s in SUITES:
        ok, res = correr(s, html)
        r[s] = res if ok else '❌ ' + res
    atrapado = any(v.startswith('❌') for v in r.values())
    etiqueta = ('CONTROL  ' + ('FALLA ' if atrapado else 'pasa  ')) if n == CONTROL else ('ATRAPADO ' if atrapado else 'VIVO     ')
    print(etiqueta + n, json.dumps(r, ensure_ascii=False), flush=True)
    subprocess.run(['git', '-C', str(WT), 'checkout', '--', 'shot-375-home.png'], capture_output=True)
    return {'atrapado': atrapado, **r}

# El control va primero y decide si la corrida vale.
control = probar(CONTROL)
if control.get('error') or control.get('atrapado'):
    print(f'\nCORRIDA INVÁLIDA: el control, que no rompe nada, no pasó: {json.dumps(control, ensure_ascii=False)}')
    print('Las suites fallan sin mutante: arreglar eso primero. Ningún mutante se corrió.')
    sys.exit(2)

resultados = {n: probar(n) for n in mutantes}
print(f'(copias y resultados en {OUT})')
(OUT / 'resultados.json').write_text(json.dumps({CONTROL: control, **resultados}, ensure_ascii=False, indent=1),
                                     encoding='utf-8')
errores = [n for n, r in resultados.items() if 'error' in r]
vivos = [n for n, r in resultados.items() if 'error' not in r and not r['atrapado']]
atrapados = len(resultados) - len(vivos) - len(errores)
print(f"\ncontrol: pasa todo · {atrapados}/{len(resultados)} mutantes atrapados; vivos: {vivos}"
      + (f'; ERROR (actualizar el par): {errores}' if errores else ''))
sys.exit(1 if vivos or errores else 0)
