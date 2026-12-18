# Dado oculto 2.1

Aplicación local para explorar si las características de una tirada de dado bajo una taza permiten anticipar la cara superior. No hay evidencia aquí de rendimiento superior al azar.

## Inicio

En Windows, ejecutá `py iniciar.py` desde la carpeta del proyecto. Se abre http://127.0.0.1:8765/. Instalá Python 3 y las dependencias indicadas en `requirements.txt` (`py -m pip install -r requirements.txt`); el análisis de audio usa `ffmpeg` instalado localmente y accesible en PATH. Mantené abierta la terminal; Ctrl+C detiene el servidor.

La versión de laboratorio recibe clips en la PC por `/analyze`; los archivos temporales se eliminan tras el análisis. Los registros y videos quedan en IndexedDB del navegador/origen. Exportá los datos antes de borrar los datos del sitio.

## Calibración y pruebas

La calibración requiere un mínimo de cinco videos, sin máximo fijo. Cada ejemplo puede capturarse con **Grabar** o cargarse desde un archivo de video. La captura solicita cámara y, por defecto, micrófono. La opción de sonido permite controlar esa captura. El panel incorpora además los 23 videos históricos que cuentan con `reviewFeatures` de video/movimiento; esa revisión se calculó sin audio y excluyendo el propio video.

Al alcanzar el mínimo se pueden hacer pruebas ciegas. Cada prueba queda asociada a un `calibrationId`, que identifica el conjunto de calibración usado; las pruebas se muestran agrupadas por ese identificador. Registrá la cara inicial cuando se conozca, mostrale al sistema la taza cerrada y revelá el dado luego de ver la predicción. Conservá todos los intentos.

Se comparan A (video), B (cara inicial), C (movimiento) y D (combinación). D incorpora audio cuando hay al menos cinco ejemplos de calibración con sonido compatible; de lo contrario combina movimiento y cara inicial. La modalidad sonora depende de la disponibilidad y calidad de la pista. Las métricas son exploratorias y no demuestran generalización.

## Wi-Fi legacy

`py iniciar.py --celular` conserva la aplicación legacy para teléfonos en la misma red. Sirve por HTTP local y procesa clips en el dispositivo. La cámara directa depende de HTTPS o localhost. No abras puertos del router.

Cada tirada de la bitácora tiene su propio reproductor para consultar el video guardado. En la PC también se puede solicitar un oscilograma bajo demanda; la app llama a `/waveform`, y el servidor usa `ffprobe` y `ffmpeg` locales para inspeccionar la pista y generar la visualización. El estado distingue audio presente (incluso si es silencio), ausencia de pista y error al inspeccionar o decodificar. El oscilograma no se genera hasta que se solicita.

El almacenamiento es propio de cada perfil y origen del navegador. Chrome y Orca, por ejemplo, mantienen bases IndexedDB separadas; un video guardado en uno no aparece automáticamente en el otro.

## Importar TAR y comprobar audio

En una bitácora vacía se puede importar un archivo **Videos y datos (TAR)** como copia independiente. La importación agrega registros y clips a esa base local; no mezcla ni sincroniza automáticamente datos de otro navegador. **Comprobar audio local** inspecciona una pista disponible sin cambiar la calibración ni las predicciones. La escala visual del oscilograma se ajusta automáticamente según el pico medido en dBFS.

En los 23 videos históricos revisados se detecta señal de audio. Esto no demuestra que la señal corresponda al sonido útil del dado: por eso esos videos siguen aportando solo características sin audio a la calibración.

## Cámara, borrador y confirmación

Al abrir la app se solicita acceso a la cámara. Usá **Encender/Apagar cámara** para controlar la vista; el micrófono se solicita recién al iniciar una grabación. Después de grabar o cargar un clip, queda un borrador persistente local separado de la bitácora y de su exportación. **Ver toma** reproduce el clip y permite consultar el oscilograma. **Reintentar** descarta el borrador actual y vuelve al encuadre. **Confirmar y guardar** añade la toma a la bitácora activa, inicia el análisis y calcula la predicción; después se revela y registra el resultado real.

## Sesiones y reutilización de pruebas

**Reiniciar tiradas** crea una sesión vacía después de confirmar. El selector **Sesión** permite volver a sesiones anteriores; cada sesión queda separada en el almacenamiento local del navegador sin que reiniciar borre las anteriores. La exportación incluye únicamente la sesión activa.

**Usar pruebas como calibración** incorpora en lote las pruebas terminadas de las etapas ciega, validación y confirmación que tengan resultado y análisis. Cada prueba se incorpora una sola vez. Los puntajes originales se conservan; el nuevo conjunto solo afecta predicciones futuras. No se puede cambiar de sesión ni recalibrar mientras haya una tirada pendiente o un borrador de captura.
