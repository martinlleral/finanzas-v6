# Archivos de terceros

La app los sirve ella misma: no depende de que un servidor ajeno conteste.
El 27/12/2026 el CDN que se usaba rechazó la conexión de una casa entera, y sin
estos archivos un gasto se veía cargado y no subía.

| Archivo | Paquete de npm | Licencia |
|---|---|---|
| `chart-4.6.4.js` | `chart.js@4.6.4` (`dist/chart.umd.min.js`, sin la línea del source map) | MIT, `LICENSE-chart.md` |
| `confetti-1.6.0.js` | `canvas-confetti@1.6.0` (`dist/confetti.browser.js`) | ISC, `LICENSE-confetti` |
| `qrcode-1.4.4.js` | `qrcode-generator@1.4.4` (`qrcode.js`) | MIT, en la cabecera del archivo |
| `outfit-*.woff2` | `@fontsource/outfit@6.0.0` | OFL 1.1, `LICENSE-outfit` |
| `icono-*.png` | propios | — |

Se bajaron del registro de npm con el sha512 verificado. Para actualizar uno, el
archivo nuevo va con su versión en el nombre (así el teléfono no usa el viejo) y
se cambia en `index.html`. Si se toca la tipografía, volver a medir el `0.62` del
`clamp()` del monto (ver CLAUDE.md).
