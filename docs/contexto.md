# Contexto del experimento

Exploramos el claim de timbidefi en [X](https://x.com/timbidefi/status/2133287294731702302): anticipar la cara superior de un dado bajo una taza.

## Versión 2.1

`iniciar.py` sirve el laboratorio local en `127.0.0.1`; `web/app.js` coordina la sesión, `web/models.js` calcula modelos y `web/panel.js` presenta resultados. El servidor pasa los clips a `analisis.py` mediante `/analyze`; `ffmpeg` local extrae características de audio. Los archivos temporales se eliminan al finalizar el análisis. IndexedDB conserva registros y videos en el navegador/origen.

La calibración tiene un mínimo de cinco ejemplos y no impone máximo. Se puede grabar o cargar un video; la grabación solicita micrófono predeterminado junto con cámara, salvo que se desactive sonido. Los 23 videos históricos con `reviewFeatures` de video/movimiento también participan en calibración, sin audio. Esa revisión histórica excluye el propio video de cada predicción.

Las pruebas ciegas guardan el `calibrationId` del conjunto utilizado y el panel las agrupa por calibración. A usa video, B cara inicial, C movimiento; D combina movimiento y cara inicial y, al disponer de al menos cinco ejemplos sonoros compatibles, incorpora también audio.

## Resultados exploratorios

Revisión histórica sin audio: 23/23 videos revisados; A 6 aciertos, B 3, C 1 y D 2; 13 caras iniciales registradas. Histórico ciego original: 1/10. Son muestras exploratorias pequeñas y no prueban rendimiento superior al azar ni generalización.

`prueba_flujo.py` pasó en Edge simulado recuperación, TAR y transición a validación. Comprueba el flujo, no la hipótesis ni una captura física.

## Modo Wi-Fi

`py iniciar.py --celular` sigue sirviendo la interfaz legacy por HTTP en la red local, con procesamiento en el teléfono. No corresponde al laboratorio 2.1.

## Reproductor y diagnóstico de audio

La bitácora ofrece reproductor individual para cada tirada. En la aplicación de PC, el oscilograma se solicita bajo demanda mediante `/waveform`; se genera localmente con `ffprobe` y `ffmpeg`. La interfaz diferencia pista con audio (incluido silencio), archivo sin pista de audio y error de inspección/decodificación. No se produce el oscilograma hasta que se solicita. La persistencia IndexedDB depende del navegador y del origen: Chrome y Orca tienen almacenamientos separados, sin sincronización automática.

## Importación TAR y verificación local

La bitácora vacía permite importar **Videos y datos (TAR)** como copia independiente en ese almacenamiento del navegador. El botón **Comprobar audio local** permite inspeccionar una pista disponible sin alterar calibración ni predicciones. La escala vertical del oscilograma se ajusta automáticamente al pico medido en dBFS.

Los 23 videos históricos presentan señal detectable, pero eso no acredita que sea sonido útil del dado. Se mantienen como ejemplos de calibración sin audio; la inspección no modifica ese conjunto.

## Captura y ciclo de una tirada en PC

Al abrir la aplicación se solicita la cámara; los controles **Encender/Apagar cámara** permiten activar o detener la vista. El micrófono se solicita al comenzar una grabación. Una grabación o un clip cargado se conserva como borrador local persistente fuera de la bitácora y de su exportación. **Ver toma** muestra el clip y su oscilograma. **Reintentar** descarta el borrador y vuelve al encuadre. **Confirmar y guardar** registra la toma en la bitácora activa, ejecuta el análisis y genera la predicción; entonces se puede revelar y anotar la cara final.

## Sesiones en PC

**Reiniciar tiradas** crea una sesión vacía previa confirmación. El selector **Sesión** permite regresar a una sesión anterior; las sesiones se almacenan separadas en el navegador y reiniciar no las elimina. La exportación corresponde solo a la sesión activa.

**Usar pruebas como calibración** importa en lote pruebas finalizadas de test, validación y confirmación que tengan resultado y análisis. Cada prueba se incorpora una sola vez. Esto preserva los puntajes históricos y modifica únicamente la calibración de predicciones futuras. Los cambios de sesión y esta incorporación quedan bloqueados si hay una tirada pendiente o un borrador.
Los marcadores experimentales de posibles impactos derivados de picos del oscilograma son solo una ayuda visual: no identifican la fuente del sonido ni modifican la predicción.
