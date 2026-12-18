# Alertas Regionales (Alerta y Movilización Regional)

Documento funcional y técnico del módulo, versión 1.24.0 (migraciones 0123 a 0129; ni la 1.22.0, ni la 1.23.0 ni la 1.24.0 agregan ninguna). Cómo se despliega, qué correr y en qué
orden está en las secciones 78, 80 y 81 de `DEPLOYMENT.md`. Este archivo explica **qué hace el módulo, quién puede qué, cómo funcionan los
avisos y dónde están sus límites**.

## 1. Qué es y qué no es

La Coordinación Regional convoca a uno o varios cuarteles de su Regional por **alerta amarilla** (prepararse e informar los
recursos que podrían salir) o **alerta roja** (movilizarse). Cada cuartel confirma la recepción, informa sus recursos en una
ficha y, si es roja, marca la salida y el retorno. Todo queda registrado con persona, cuartel y hora del servidor, y al terminar
cada convocatoria queda un informe que no se borra.

**No es:**

- Un rastreador. No hay GPS ni seguimiento en tiempo real de personas o móviles: solo el **enlace** de ubicación que carga la
  persona (y, si el enlace las trae, las coordenadas que se leen de él), que se muestran como dato.
- Una consulta de "¿pueden o no?". El cuartel convocado **está obligado a responder**: no existe un botón de "no puedo". Lo que
  se registra es la confirmación de recepción y los recursos que informa.
- Un reemplazo del contacto humano. Si un cuartel no responde, la Coordinación lo llama (o le escribe por WhatsApp) y deja
  registrado ese contacto.
- Una garantía de que el teléfono suene. Ver la sección 9 (límites de una PWA).

Las reglas del módulo (quién puede qué, en qué estado está cada cuartel, cuándo se repite un aviso) viven en la base de datos, no en la interfaz.

## 2. Quién puede qué

| Quién | Qué puede hacer |
|---|---|
| **Informática y Estadística** (`informatica_r4`) | Todo: es la autoridad máxima del módulo. Único rol que ve la **Auditoría** general. Puede iniciar simulacros y dar permisos de informe. |
| **Coordinador Regional** (`coordinador_regional`, rol nuevo, 0123) | Crea, administra, levanta y finaliza convocatorias de su Regional; elige los cuarteles amarillos y rojos; pasa de amarilla a roja; autoriza y revoca delegados; configura los receptores de cada cuartel; edita o reabre fichas; registra contactos telefónicos; consulta informes y otorga permisos temporales; inicia simulacros. Solo Informática asigna este rol. |
| **Delegado** (autorizado por el Coordinador) | Crea, administra y levanta convocatorias mientras la autorización esté vigente (hasta que se revoque; no vence sola). Ve los informes de las convocatorias que creó. No administra delegados ni receptores ni inicia simulacros. |
| **Receptor de un cuartel** | Recibe el aviso, confirma, completa la ficha y marca salida y retorno **de su cuartel y de esa convocatoria**. Nunca ve otra convocatoria ni los recursos de otro cuartel. |
| **Cualquier otra persona** | No ve el módulo: ni el menú, ni la pantalla, ni los avisos. La base lo rechaza aunque alguien escriba la dirección a mano. |

No se tocaron los permisos de los demás roles. **Secretario Regional y Director de Escuela no reciben esta autoridad**: son
autoridades administrativas y de Escuela, no de movilización (por eso se creó un rol nuevo en lugar de reutilizarlos).

### Receptores de cada cuartel

La Coordinación configura (en *Alertas Regionales → Configuración*) quiénes reciben el aviso de cada cuartel. Pueden ser personas
del cuartel o de otro cuartel (queda marcado como "de otro cuartel"). Al armar una convocatoria se puede usar la lista
configurada, elegir a otras personas o convocar a todas las personas activas del cuartel. Mientras la convocatoria está activa,
la Coordinación puede **agregar o cambiar** receptores: los nuevos reciben el aviso en el acto.

**El primero que confirma es el responsable de la respuesta del cuartel.** Su confirmación corta las repeticiones para todos
los receptores de ese cuartel; el resto ve quién respondió y a qué hora.

## 3. Ciclo de una convocatoria

### Estados de la convocatoria

`borrador` → `activa` → (`movilizacion_parcial`, `rojas_levantadas`, `amarillas_levantadas`) → `finalizada` → `archivada`.

- Un **borrador** no avisa a nadie: sirve para preparar la convocatoria y se puede emitir después.
- Al **emitir**, cada cuartel convocado recibe su primer aviso.
- **Finalizar** levanta lo que quedara abierto y deja la convocatoria como finalizada; queda **archivada** cuando ya no hay
  unidades por confirmar su retorno. Nada se borra desde la aplicación: ni convocatorias ni historial.
- Pueden existir **varias convocatorias a la vez**; un cuartel puede estar en más de una.

### Datos de una convocatoria

Cuartel que solicita, descripción de lo que ocurre (obligatoria), colaboración necesaria, **ubicación**, instrucciones generales y,
para la roja, una instrucción adicional. Fecha y hora, quién la creó y si es **real** o **simulacro** los pone el servidor.

La **ubicación** son solo dos datos, los dos opcionales:

- **Enlace de ubicación**: el que la persona copia desde Google Maps, Apple Maps, Waze u otro mapa (sirven también los enlaces
  cortos que comparte el teléfono). Solo `http` o `https`; sin espacios; hasta 500 caracteres. El campo explica qué falta si el
  enlace no sirve.
- **Referencia o indicaciones**: texto libre ("ruta 9, pasando el puente, portón azul").

**No se cargan coordenadas a mano.** Si el enlace trae coordenadas fiables (por ejemplo `@-31.62,-63.41`) la aplicación las lee y
las guarda por dentro, para poder abrir el punto exacto; si no las trae, quedan vacías. Nunca se muestran como números ni se
piden. Quien recibe el aviso ve un botón grande **"Abrir ubicación en Google Maps"** (o el mapa que corresponda al enlace).
Una convocatoria sin enlace ni referencia es válida (un simulacro rápido se crea así).

### Estados de cada cuartel

`pendiente` (aviso emitido, sin confirmar) → `recibida` / `preparando` (alguien confirmó; se arma la ficha) → `ficha_enviada` →
(si es roja) `roja_recibida` → `desplazandose` → `retorno`. Aparte: `sin_respuesta` (5 minutos sin confirmar) y `levantada`.

### Alerta amarilla

1. El aviso llega como notificación y, con la aplicación abierta, como **pantalla completa** con sonido.
2. Se repite **cada 60 segundos** hasta que alguien del cuartel confirma.
3. El botón **"Recibir y preparar recursos"** confirma la recepción, deja a esa persona como responsable y abre la ficha.
4. La ficha se completa y se envía (sección 5). Al enviarla queda bloqueada.
5. El cuartel queda "en preparación" hasta que la Coordinación lo pase a roja o lo levante.

### Pasar de amarilla a roja

La Coordinación elige qué cuarteles pasan a roja, puede agregar una instrucción propia, un punto de referencia distinto y
cambiar receptores. Cada cuartel recibe un aviso rojo nuevo (que se repite hasta confirmar). Al confirmar ve el **resumen de
recursos** que ya había informado y puede pulsar **"Unidad desplazándose"**; al volver, **"Retornó a su jurisdicción"**.

### Alerta roja directa (sin pasar por amarilla)

El cuartel recibe la roja de entrada. Tiene que confirmar la recepción y completar una **ficha rápida obligatoria** (al menos una
unidad, con efectivos y responsable). Recién entonces habilita **"Confirmar salida y marcar unidad desplazándose"**. La base
rechaza la salida sin ficha completa aunque alguien intente saltarse la pantalla.

### Si un cuartel no responde

A los **5 minutos** del aviso sin confirmación, la base lo pasa a **"Sin respuesta"**, avisa a la Coordinación, a los delegados y a
Informática con una alerta crítica, y deja marcada una **advertencia de contacto pendiente**. La consola muestra los botones
**Llamar al cuartel**, **Llamar** a cada receptor y **WhatsApp** (con un mensaje ya escrito), y el formulario **Registrar
contacto** (medio, resultado, con quién habló, a quién delegó, observaciones). Mientras no haya contacto registrado, la
convocatoria muestra la advertencia. **Los avisos al cuartel siguen repitiéndose**: registrar el contacto no los corta; los corta
la confirmación de un receptor.

### Levantar

La Coordinación puede **levantar las rojas**, **levantar las amarillas** o **levantar un cuartel** (con motivo). Si una unidad ya
estaba desplazándose, su cuartel recibe **"Convocatoria levantada. Confirme retorno a su jurisdicción."** y debe confirmar el
retorno. Levantar no borra nada.

### Reabrir y corregir fichas

Una ficha enviada está bloqueada para el cuartel. La Coordinación puede **editarla** (queda registrado el antes y el después y el
cuartel recibe un aviso) o **reabrirla** (con motivo; no se puede reabrir con la unidad ya desplazándose).

## 4. Simulacros

Solo Informática y el Coordinador Regional pueden iniciarlos. Un simulacro se comporta igual que una convocatoria real (mismos avisos,
fichas y registro) pero:

- Lleva siempre la leyenda **"SIMULACRO — NO MOVILIZAR RECURSOS"**: en el aviso a pantalla completa, en la notificación, en la
  consola y en el informe. No se puede ocultar.
- Se guarda aparte (pestaña **Simulacros**) y no se mezcla con las convocatorias reales en los listados ni en los totales.
- En un simulacro la autoridad puede elegir como receptor a cualquier persona activa (para probar sin molestar a los receptores
  configurados).

### Simulacro rápido

Es la forma de ensayar sin llenar un formulario: solo pide **a quién** y **con qué nivel** (amarilla o roja directa). Todo lo demás
es un escenario predefinido y siempre es un simulacro (nunca se mezcla con las convocatorias reales):

| Dato | Valor predefinido |
|---|---|
| Título | **Simulacro de convocatoria regional — IIFF en Villa del Rosario** |
| Tipo de emergencia / localidad | IIFF / Villa del Rosario |
| Solicita | Coordinación Regional |
| Mensaje | Ejercicio de comunicación. Es solo un ejercicio: no se debe movilizar ningún recurso real. |
| Leyenda | **SIMULACRO — NO MOVILIZAR RECURSOS** (fija, no se puede quitar) |
| Ubicación | ninguna (sin enlace ni coordenadas) |

- Se entra desde **Alertas Regionales → "Iniciar simulacro rápido"** o desde la tarjeta de Alertas Regionales del Inicio. Solo lo
  ven Informática y Estadística y el Coordinador Regional (un delegado no inicia simulacros).
- Alcance: todos los cuarteles o los que se elijan. Antes de iniciar pide una confirmación que dice a cuántos cuarteles y en qué nivel.
- **"Modificar datos del simulacro"** está plegado; al abrirlo se pueden cambiar tipo, localidad y mensaje, y hay un botón
  para volver a los datos predefinidos. Las validaciones son las de siempre (el título y el mensaje no pueden quedar vacíos ni pasarse de largo).
- El formulario conserva un borrador en el dispositivo: si se cierra sin querer, lo elegido se recupera al volver.
- Los valores predefinidos viven en **un solo archivo** (`frontend/src/lib/regionalAlertDrillTemplate.ts`); no están en la base.
- Se guarda como cualquier simulacro (`kind = 'simulacro'`, código `SIM-AAAA-NNNN`): aparece en la pestaña **Simulacros**, lleva la
  leyenda en el aviso, la notificación, la consola y el informe, y no cuenta en los totales de las reales. Con la roja directa sigue
  rigiendo la regla de siempre: no se marca la salida sin la ficha rápida.

Para un simulacro con otro escenario sigue estando **Simulacro personalizado** (formulario completo, `?tipo=simulacro`).

## 5. Ficha de recursos

Se arma por **unidad**: se elige un **móvil real** del cuartel (de *Cuarteles → Móviles*), se informa la cantidad de efectivos, el
equipamiento (texto libre) y el responsable de la unidad. **La capacidad de agua la copia el servidor del móvil**: nadie la
escribe ni la modifica en la ficha. Los totales (unidades, efectivos, litros) se calculan en el servidor.

- El receptor guarda en borrador (se guarda solo cada pocos segundos y tiene copia local si se corta la conexión).
- Para **enviar** hace falta al menos una unidad con efectivos mayores que cero y responsable.
- Enviada, queda **bloqueada**. Cada guardado lleva un número de versión para que dos personas no se pisen.

## 6. Informes, archivo y permisos temporales

Al finalizar queda un **informe completo** armado desde los datos guardados (no se puede alterar): identificador, real o
simulacro, quién la pidió y quién la creó, descripción y ubicación, cuarteles amarillos y rojos, receptores, confirmaciones y
tiempos de respuesta, fichas, móviles, efectivos, agua, equipamiento, responsables, unidades desplazadas y retornos, faltas de
respuesta y contactos, cambios y reaperturas, levantamientos, motivo de finalización y línea de tiempo.

- **Quién lo ve y lo descarga (PDF o CSV):** Informática y el Coordinador Regional siempre; un delegado, el de las convocatorias
  que creó.
- **Un cuartel que participó** puede **pedir acceso** desde su historial. La Coordinación o Informática lo otorga por **24 horas**:
  solo ver, solo descargar o ambas. Vence solo y se puede rechazar. Cada consulta y cada descarga queda registrada.
- Las convocatorias **no se borran desde la interfaz**: el archivo es permanente.
- La **Auditoría general** (*Auditoría*) la ve solamente `informatica_r4`; los movimientos del módulo aparecen ahí con textos en
  español ("Convocatoria emitida", "Cuartel sin respuesta", "Ficha modificada por la Coordinación", etc.).

## 7. Cómo está construido

### 7.1 Base de datos (migraciones 0123 a 0129)

| Migración | Qué hace |
|---|---|
| `0123_regional_alerts_role` | Agrega el valor `coordinador_regional` al enum `role_key`. **Va sola**: Postgres no deja usar un valor nuevo de un enum en la misma transacción. |
| `0124_regional_alerts_core` | Tablas, RLS (solo lectura), historial inmutable, publicación Realtime. |
| `0125_regional_alerts_access` | Quién opera, `regional_alert_my_access`, configuración de receptores y delegados, lectura de convocatorias. |
| `0126_regional_alerts_convocatorias` | Crear, emitir, modificar, sumar cuarteles, receptores, pasar a roja, confirmar recepción, `regional_alerts_kick()`. |
| `0127_regional_alerts_respuesta` | Ficha, desplazamiento, retorno, levantar, finalizar, contacto. |
| `0128_regional_alerts_reports` | Informe, descarga y permisos temporales de 24 horas. |
| `0129_regional_alerts_dispatcher` | Repetición cada 60 s, falta de respuesta a los 5 min, cola de avisos, tarea de `pg_cron` y módulo en `release_modules()`. |

**Tablas:** `regional_alerts`, `regional_alert_stations`, `regional_alert_receivers`, `regional_alert_confirmations`,
`regional_alert_units`, `regional_alert_contacts`, `regional_alert_events` (historial, solo se agrega),
`regional_alert_report_access`, `regional_alert_delegates`, `regional_alert_station_receivers`,
`regional_alert_push_attempts` (cola y resultado de cada aviso).

**Reglas de seguridad que no dependen de la interfaz:**

- Ninguna tabla tiene políticas de `insert`, `update` ni `delete` para usuarios: a `authenticated` solo se le da `select`, con
  RLS. **Toda escritura pasa por funciones `SECURITY DEFINER`** (`regional_alert_*`) con `search_path` fijo, que comprueban a
  mano quién llama, de qué cuartel es y en qué estado está la convocatoria. Las funciones internas (`ra_*`) no se le dan a nadie.
- La **hora, la autoría, la capacidad de agua y los totales los pone el servidor**. Nadie manda una hora ni un nombre.
- Dos personas operando a la vez no se pisan: se bloquea siempre primero la convocatoria y después sus cuarteles, el primero que
  llega gana y el segundo ve el estado ya cambiado; las ediciones llevan versión.
- Cada hecho importante queda en la línea de tiempo (`regional_alert_events`, inmutable desde la API) y en `audit_logs`.
- Los tokens de acuse, las claves y las suscripciones push **no** están en el historial ni en los textos de los avisos.

La versión 1.22.0 **no agrega migraciones**: la base ya aceptaba coordenadas nulas y un enlace vacío (`regional_alert_create` y
`regional_alert_update` los convierten en `null`, y la restricción `regional_alerts_coordinates_pair` solo exige que latitud y longitud vengan juntas).
Simplificar la ubicación y el simulacro rápido son cambios de interfaz; el escenario del simulacro se guarda en las columnas
de siempre (título y tipo dentro de la descripción, mensaje en "colaboración necesaria", localidad en el punto de referencia).

### 7.2 Avisos (Edge Function y service worker)

- **`dispatch-regional-alerts`** (Edge Function, `--no-verify-jwt`): toma avisos de la cola de a tandas (`FOR UPDATE SKIP LOCKED`,
  sin pisarse con otra copia), los manda por Web Push y registra cómo salió cada uno. Reintenta hasta 3 veces. Autoriza con el
  encabezado `x-cron-secret` (el mismo mecanismo seguro que `send-push-system`); el acuse del dispositivo usa un token de un
  solo uso y no lleva secreto.
- **`pg_cron`** corre `regional_alerts_run()` cada 15 segundos (cada minuto si la versión de `pg_cron` no admite segundos) y
  `pg_net` despierta a la función cuando hay avisos en cola. **No depende de que alguien tenga la aplicación abierta.**
- **`send-push-system` no se tocó**: el aviso de una alerta es otro canal, con su propia repetición.
- **Service worker (`frontend/src/sw.ts`)**: muestra la notificación, manda el acuse al despachador, avisa a las ventanas abiertas para
  que muestren la pantalla completa y resuelve qué hacer cuando la persona toca la notificación (7.2.2). La lógica de abrir la
  ventana correcta está en `frontend/src/lib/pushOpen.ts`, un módulo aparte que se prueba sin navegador.

#### 7.2.1 Cómo es la notificación

La arma `backend/supabase/functions/_shared/regionalAlertPayload.ts` (el mismo código lo prueban `alerts-check.mjs` y el despachador).
Pensada para entenderse **en la pantalla bloqueada, de un vistazo**:

| Qué | Valor |
|---|---|
| Título (máx. 48 caracteres) | `ALERTA ROJA` · `ALERTA AMARILLA` · simulacro: `SIMULACRO · ALERTA ROJA` / `SIMULACRO · ALERTA AMARILLA` · repetición: `… SIN CONFIRMAR` · amarilla que pasa a roja: `AHORA ES ALERTA ROJA` · `CONVOCATORIA LEVANTADA` · a la Coordinación: `SIN RESPUESTA · <cuartel>` |
| Texto | En un simulacro empieza por **`SIMULACRO — NO MOVILIZAR RECURSOS.`**; sigue `Movilización.` (roja) o `Preparación.` (amarilla), quién solicita y qué necesita, el lugar y "Tocá para abrir y confirmar." |
| Icono e insignia | los de las demás notificaciones de SIGER4 (`/icons/push-informatica-512.png`, `/icons/push-badge-192.png`) |
| Vibración sugerida | roja: 800-200-800-200-800-200-800 ms · amarilla: 500-200-500-200-500 · levantamiento: 4 pulsos cortos · informativa: 200-100-200 |
| Que no desaparezca sola | `requireInteraction` en los avisos que piden una acción (roja, amarilla, falta de respuesta) |
| Reemplazo | una `tag` por cuartel y convocatoria, con `renotify`: la repetición **reemplaza** a la anterior (no se apilan) y vuelve a sonar y vibrar. El `topic` de Web Push hace que, si el teléfono estaba sin conexión, solo llegue el último aviso |
| Vigencia (TTL) y urgencia | avisos urgentes y falta de respuesta: 10 minutos · confirmación: 5 · el resto: 1 hora; urgencia `high` |
| Idioma y hora | `es-AR` y la hora en que se mostró |
| Datos para abrirla | `url` de la convocatoria, `alert_id`, `alert_station_id`, `alert_kind` y `require_interaction` |

Todo esto es **lo que SIGER4 pide**; lo que el teléfono hace con ello se explica en la sección 9. Con la aplicación abierta y a la
vista, la notificación del sistema se mantiene, pero las que ya no corresponden (la confirmó alguien, se levantó la convocatoria) se
cierran solas desde la aplicación (nunca las de falta de respuesta, movilización o retorno, que son de la Coordinación).

#### 7.2.2 Qué pasa al tocar la notificación

El destino es **siempre la convocatoria** (nunca el Inicio primero):

1. Si hay una ventana de SIGER4 abierta, se **enfoca** y se le pide que navegue con su propio router (sin recargar la aplicación;
   espera un acuse de 1,2 segundos).
2. Si esa ventana no contesta (una pestaña vieja), se la navega directamente.
3. Si no hay ninguna ventana, se abre una nueva en la convocatoria.
4. Cada paso está protegido: si uno falla se intenta el siguiente. Un destino de **otro sitio**, vacío o ilegible se descarta y se
   usa `/notificaciones` (tocar una notificación nunca saca a la persona de SIGER4).
5. Si no hay sesión iniciada, se pide ingresar y **al ingresar se vuelve a la convocatoria** (no al Inicio).

Un service worker nuevo queda **en espera** hasta que la persona toca "Actualizar ahora" en el aviso "Hay una actualización de SIGER4 disponible" (comportamiento de
siempre de SIGER4). Mientras tanto el anterior sigue funcionando: ignora sin romperse los datos nuevos de la notificación y
la abre como antes, de modo que publicar la aplicación y la función en cualquier orden no rompe nada.

**Tres cosas distintas, que la base guarda por separado y la interfaz nunca confunde:**

1. **Enviado**: el servicio push aceptó el mensaje.
2. **Procesado por el dispositivo**: el service worker recibió y mostró la notificación (acuse).
3. **Confirmado por una persona**: alguien abrió la alerta y confirmó (con nombre y hora).

Solo la tercera cuenta como "cuartel informado". Un push enviado no significa que alguien lo haya visto.

### 7.3 Interfaz

| Ruta | Para qué |
|---|---|
| `/alertas-regionales` | Activas, Historial y Simulacros. |
| `/alertas-regionales/nueva` | Crear una convocatoria (`?tipo=simulacro` para un simulacro personalizado). En el celular es una hoja a pantalla completa, con encabezado y acciones fijas. |
| `/alertas-regionales/simulacro-rapido` | Simulacro rápido (solo Informática y Coordinador). |
| `/alertas-regionales/:id` | Consola de la Coordinación o respuesta del cuartel (la base decide cuál corresponde). |
| `/alertas-regionales/:id/informe` | Informe, con descarga PDF y CSV. |
| `/alertas-regionales/configuracion` | Receptores por cuartel y delegados (solo autoridad). |
| `/alertas-regionales/informes` | Solicitudes y permisos de informes (autoridad) o historial propio (cuarteles). |

Además: el **indicador del encabezado**, la **tarjeta de Alertas Regionales en el Inicio** y la **pantalla operativa a pantalla
completa** (9.1: roja, no se puede postergar ni cerrar con Escape; amarilla, se puede ocultar un minuto en esa pantalla, pero el
aviso por notificación sigue repitiéndose hasta que alguien confirme). Desde la 1.23.0 la pantalla operativa la muestra **una sola
pieza global, la puerta (`RegionalAlertGate`, sección 14)**, que no depende del indicador del encabezado ni de la campanita. Se
mantiene al día con Realtime, con los mensajes del service worker y con una consulta periódica de respaldo (cada 8 s si hay algo
que atender, 30 s con Realtime sano).

**Tarjeta del Inicio.** Va arriba de todo, para Informática, el Coordinador y los delegados (quien recibe el aviso de un cuartel ve
la tarjeta de su aviso):

- **Sin convocatorias abiertas**: una tarjeta tranquila (no roja) con **Iniciar convocatoria**, **Iniciar simulacro rápido** (solo
  Informática y el Coordinador), **Convocatorias activas** e **Historial**.
- **Con convocatorias abiertas**: una tarjeta por cada una (hasta 3; si hay más, un acceso a "Ver las N convocatorias abiertas"),
  la real antes que el simulacro y la roja antes que la amarilla. Cada variante se distingue por más que el color: **roja**,
  **amarilla** o **simulacro** (borde punteado y la leyenda fija). Desde la 1.23.0 cada tarjeta es una superficie sobria con una
  barra lateral de estado de 8 px (el color comunica el nivel; el borde punteado y la leyenda, el simulacro), el recuadro **Sin
  confirmar** relleno para que sea lo primero que se lea y un único botón de acción del color del nivel. El halo animado que la
  rodea es lo único que se mueve en el Inicio y se apaga con "reducir movimiento".
- **Los números son los de la base** (`regional_alert_list`), nunca se calculan ni se inventan en pantalla:
  **Convocados** (todos los cuarteles de la convocatoria), **Confirmaron** (de los que siguen vigentes, los que ya confirmaron la
  recepción), **Sin confirmar** (los vigentes que todavía no confirmaron, incluidos los "sin respuesta") y **Desplazándose**
  (unidades en camino). Los cuarteles ya levantados o retornados figuran en *Convocados* pero no en los otros dos, por eso los
  números no tienen por qué sumar.
- Si hay cuarteles **sin respuesta**, un recuadro de advertencia lo dice (y cuántos contactos faltan registrar) y el botón **Abrir
  convocatoria** lleva a la consola.

## 8. Qué ve cada pantalla de la configuración

- **Receptores por cuartel**: lista de los cuarteles con sus receptores, móviles operativos y teléfono; se editan con un selector
  de personas (del cuartel o del directorio de la Regional).
- **Delegados**: personas autorizadas por el Coordinador, con quién las autorizó, cuándo y nota; las revocadas quedan en
  "Autorizaciones anteriores".

## 9. Qué puede y qué no puede hacer una PWA (límites reales)

SIGER4 es una aplicación web instalable (PWA), no una aplicación nativa. Hay **tres planos distintos** y conviene no mezclarlos:

### 9.1 Con la aplicación abierta (lo controla SIGER4)

- **Aparece solo**: la puerta global (sección 14) muestra la pantalla operativa al abrir la aplicación, al volver del segundo plano,
  al recuperar la conexión y al llegar el aviso del sistema, sin tocar la campanita ni el indicador del encabezado.
- **Aviso a pantalla completa**: ocupa todo el alto visible (con las áreas seguras del teléfono), el contenido de atrás queda
  bloqueado, la roja no se puede postergar ni cerrar con Escape y la acción principal ("Confirmar recepción…") queda siempre a mano
  abajo, sin desplazarse. Si hay varias alertas, muestra la más urgente ("1/2") y deja las otras a un toque.
- **Sirena propia y vibración**: solo **mientras el aviso está a la vista** y **después de un primer toque** en la pantalla (los
  navegadores bloquean el audio sin una acción de la persona; el aviso lo dice). Si el audio o la vibración fallan, la confirmación
  funciona igual. Al pasar la aplicación a segundo plano se detienen y, al volver, retoman si la alerta sigue pendiente.
  `navigator.vibrate` no existe en Safari de iPhone.
- **Color de la barra de estado** (`theme-color`): rojo o amarillo mientras el aviso está a la vista; al confirmar vuelve al color
  del encabezado del tema vigente (claro u oscuro).
- Lo que se muestra se corrige solo: un aviso levantado o confirmado por otra persona desaparece en la siguiente actualización.

### 9.2 Con la aplicación cerrada o el teléfono bloqueado (lo decide el sistema operativo)

Cerrada, solo existe **una notificación del sistema** (Web Push). SIGER4 no puede mostrar una pantalla propia:

- **No puede abrirse sola** ni forzar la pantalla completa: la notificación aparece y **hay que tocarla**.
- **No puede poner su sirena ni subir el volumen**: suena el sonido del canal de notificaciones del sistema, configurado por la
  persona (en Android, el canal de Chrome o de la PWA instalada; en iPhone, el de la aplicación instalada).
- Título, texto, icono, etiqueta, vibración sugerida y "que no desaparezca sola" son **pedidos**, no órdenes. Chrome en Android los
  respeta en general; otros navegadores y **iPhone los ignoran en parte** (no hay botones de acción ni vibración propia, y la
  notificación puede resumirse o agruparse).
- **Sin botones de acción**: no se ofrece "Confirmar" dentro de la notificación. Confirmar exige una sesión autenticada y una acción
  humana visible; el service worker no guarda sesión ni la usa.
- Si el teléfono estaba sin conexión, el servicio push entrega solo el último aviso del mismo cuartel y dentro de su vigencia.

### 9.3 Lo que el módulo no puede evitar

- El **modo silencio**, **No molestar**, los modos de concentración, el **ahorro de batería** y la "optimización de batería" de cada
  fabricante; las notificaciones bloqueadas para Chrome o para la PWA; un canal de notificaciones silenciado; una aplicación
  "dormida" por días sin abrirse.
- **Cada navegador y cada fabricante se comportan distinto.** Chrome en Android es el caso previsto, todavía sin probar en un aparato
  físico. En iPhone el push solo funciona con la aplicación **instalada en la pantalla de inicio** (iOS 16.4 o posterior) y con las
  limitaciones propias de Apple.
- **Por eso no se confía en un solo canal.** Además del push, el módulo detecta la falta de respuesta a los 5 minutos y empuja a la
  Coordinación a **llamar y registrar el contacto**. La confirmación humana, no el envío, es lo que cuenta.
- Las pruebas físicas en teléfonos reales **no están hechas** (sección 11): todo lo anterior se verificó con emulación, con
  servidores simulados y con pruebas del código, no con aparatos.

### 9.4 Qué se puede prometer y qué no

| Se puede decir | No se puede decir |
|---|---|
| "Con la aplicación abierta o al abrirla, el aviso aparece solo, ocupa toda la pantalla, suena (tras un toque) y vibra." | "La alerta abre la aplicación sola." |
| "Con la aplicación cerrada, llega una notificación; al tocarla se abre la convocatoria." | "Suena como una alarma aunque el teléfono esté en silencio." |
| "Si nadie confirma, el aviso se repite cada 60 segundos y a los 5 minutos la Coordinación recibe la orden de llamar." | "Enviado significa que lo vieron." |
| "La confirmación queda registrada con nombre, hora y cuartel." | "Se puede confirmar desde la notificación." |

## 10. Pruebas automáticas

| Qué | Comando | Qué cubre |
|---|---|---|
| Base de datos local (PostgreSQL 16) | `npm run test:db` | Migraciones desde cero, **227 comprobaciones del módulo** (permisos, estados, reglas, informes, reaplicación; incluye el simulacro rápido sin coordenadas ni enlace, la roja directa que sigue exigiendo la ficha rápida, la ubicación tomada del enlace y las coordenadas a medias rechazadas), auditoría de seguridad y **51 comprobaciones de concurrencia** (dos personas a la vez). |
| Avisos, contrato y lógica del navegador | `npm run test:release` | Cuatro archivos: coincidencia de módulos con la base (122), contrato del push y despachador contra un Web Push y un Supabase simulados (88), **`alerts-app-check.mjs` (130)** y **`tokens-check.mjs` (48)**. `alerts-app-check.mjs`: la puerta global (reglas, orden, independencia de la campanita), el diagnóstico de recepción, lectura de enlaces de ubicación (Google, Apple, Waze, cortos, rechazos), escenario y datos del simulacro rápido, apertura desde la notificación con ventanas simuladas (enfocar, navegar, abrir, fallas, otro origen) y forma de la notificación en el service worker. `tokens-check.mjs`: contraste AA de cada par de colores en los dos temas, foco de los campos, escalas y tokens, y que no vuelvan a aparecer colores, tamaños, huecos, capas ni duraciones escritos a mano. |
| Pantallas | `npm run test:ui` | Todas las pantallas del módulo (incluido el simulacro rápido) y las variantes de rol, en los seis anchos (320 a 1920), claro y oscuro, más el ingreso sin sesión y el cambio de contraseña: sin desborde, accesibilidad, un `<h1>`, controles táctiles de 40 px. |
| Recorridos del módulo | `npm run test:alerts` | **1043 comprobaciones en 8 vistas** (320×568, 360×800, 390×844 y escritorio, claro y oscuro): aviso amarillo y rojo (sin "no puedo", pantalla de atrás bloqueada, ficha incompleta no se envía, no se posterga la roja, salida sin ficha rechazada, retorno), consola (llamada, WhatsApp, contacto), simulacro con leyenda, descarga real del informe en PDF y CSV, rol sin acceso, **formulario de convocatoria a pantalla completa** (encabezado y acciones fijas, teclado abierto, sin coordenadas, enlace con avisos de error, salida con confirmación), **simulacro rápido** (amarillo y rojo, alcance obligatorio, datos plegados), **tarjeta del Inicio** (con y sin convocatorias, números reales), **aviso con acción siempre a mano**, sonido y vibración que fallan, **dos convocatorias a la vez**, levantamiento, "reducir movimiento" ingreso que vuelve a la convocatoria y la **puerta global** (la pantalla aparece sola al abrir, al volver del segundo plano y con el mensaje del service worker; al tocar el aviso del sistema; con una consulta colgada; sin conexión; con el teléfono de lado; diagnóstico de recepción y sonido interno). |
| Armazón | `npm run test:shell` | **243 comprobaciones**: título del encabezado que no se corta, ítem activo del menú a la vista, esqueletos de carga, clases de utilidad con su regla, barra de estado que acompaña al tema, menú de escritorio (tiempos, cancelación, foco, Escape, toque), barra inferior por perfil, panel lateral de detalle y errores de carga que se dicen. |
| Movimiento | `npm run test:motion` | **92 comprobaciones**: bucles solo en alertas y cargas, animaciones de 420 ms o menos con solo `transform` y `opacity`, respuesta al presionar y al apuntar con mouse, interruptor «Animaciones», ingreso (válido, inválido, doble envío, pantalla del logo) y "reducir movimiento". |
| Seguridad del repositorio | `npm run security:check` | Controles estáticos de la base, funciones y secretos, y `npm audit --audit-level=high`. |

Los servidores simulados (`tests/frontend/ui/mock-supabase`) son **evidencia de pantalla**, no de seguridad: la seguridad real se
prueba contra una base de verdad (`tests/backend/db`).

## 11. Lista de pruebas físicas pendientes (Android y iPhone)

Estas pruebas **no se hicieron**: se anotan para hacerlas, con un **simulacro rápido** (no una convocatoria real), antes de depender
del módulo en una emergencia. Anotar en cada punto el modelo, la versión del sistema y qué pasó.

**Android (Chrome, aplicación instalada)**

- [ ] Instalar la PWA y activar las notificaciones desde *Mi perfil y ajustes*. Probar que llegan con la aplicación en uso.
- [ ] Con la aplicación **abierta**: iniciar un simulacro rápido amarillo y comprobar pantalla completa, que la acción de confirmar se
      ve **sin desplazarse**, sonido (tras un primer toque) y vibración; confirmar y verificar que el sonido y la vibración se cortan
      y que las repeticiones terminan.
- [ ] Con la aplicación **abierta, en la pantalla de otra aplicación** o con la pantalla apagada y encendida de nuevo: que el sonido se
      detiene al salir y vuelve al regresar si el aviso sigue pendiente.
- [ ] Con la aplicación **en segundo plano** y con el teléfono **bloqueado**: que llega la notificación (título legible en la pantalla
      de bloqueo: "SIMULACRO · ALERTA …"), su sonido y su vibración, y que **al tocarla se abre directo la convocatoria** (no el Inicio).
- [ ] Con la aplicación **cerrada del todo** (deslizada de recientes): si llega, con cuánta demora y si al tocarla abre la convocatoria.
- [ ] Con **No molestar**, modo silencio y **ahorro de batería**: anotar qué pasa (el módulo no puede evitarlo).
- [ ] Una **segunda notificación** del mismo cuartel (la repetición a los 60 s): que reemplaza a la anterior y no se apilan.
- [ ] Repetición cada 60 s durante varios minutos y **"Sin respuesta" a los 5 minutos**; que la Coordinación vea el aviso.
- [ ] Alerta **roja directa**: ficha rápida, salida y retorno, en un teléfono de 320 px de ancho.
- [ ] **Formulario de convocatoria** (con el teclado abierto): el campo activo y los botones de abajo no quedan tapados; cerrar con datos
      escritos pide confirmación; el botón "atrás" del teléfono y la **X** vuelven a la pantalla anterior.
- [ ] **Enlace de ubicación**: pegar uno de Google Maps copiado desde el teléfono (largo y corto) y comprobar que "Abrir ubicación"
      abre el mapa en quien recibe el aviso.
- [ ] **Simulacro rápido** de punta a punta, amarillo y rojo directo, a un solo cuartel de prueba.
- [ ] Dos convocatorias a la vez (una real de prueba y un simulacro): el aviso muestra la más urgente y deja la otra a un toque.
- [ ] Sin conexión durante el llenado de la ficha: que no se pierda lo escrito y que se guarde al volver.
- [ ] Dos teléfonos de un mismo cuartel: que al confirmar uno se corten las repeticiones del otro.
- [ ] Llamar y escribir por WhatsApp desde los botones de la consola.
- [ ] Tema oscuro del teléfono: leer sin esfuerzo tarjetas, bordes y avisos a pleno sol y de noche.

**Android (Chrome, aplicación instalada): lo nuevo de la 1.23.0 (puerta global)**

- [ ] Con la aplicación **abierta en una pantalla común** (Inicio, Cuarteles, Calendario): iniciar un simulacro rápido desde otro
      aparato y comprobar que la pantalla operativa **aparece sola**, sin tocar la campanita ni el indicador del encabezado.
      **Anotar la demora** (lo esperable es unos segundos: Realtime y el aviso del sistema la adelantan; el respaldo es de 8 s).
- [ ] Con la aplicación en **segundo plano** (otra aplicación encima): que llega la notificación y que **al volver a SIGER4 la
      pantalla operativa ya está**, sin tocar nada más.
- [ ] **Tocar la notificación** con la aplicación cerrada: que abre y muestra la pantalla operativa (confirmar de un toque) y que
      después de confirmar se llega a la convocatoria.
- [ ] Teléfono **de lado**: que el botón de confirmar queda a la vista y no se corta nada.
- [ ] **Sin conexión** (modo avión) con la alerta a la vista: que lo dice, que el botón no se mueve y que al volver la red lo dice.
- [ ] *Mi perfil y ajustes → Recepción de alertas*: que cada estado coincide con lo que pasa; apagar el sonido interno y comprobar que la
      alerta funciona igual. Anotar con qué volumen suena el sonido interno (es el **multimedia**, no el de notificaciones).
- [ ] **Barra de estado**: con el tema oscuro toma el color del encabezado oscuro; durante la alerta, rojo o amarillo, y después vuelve.

**Android (Chrome, aplicación instalada): lo nuevo de la 1.24.0**: ver la lista de la sección 15.4 (actualización de la PWA, diagnóstico técnico, animaciones apagadas e ingreso con una alerta activa).

**iPhone (aplicación instalada en la pantalla de inicio, iOS 16.4 o posterior)**

- [ ] Que llegan las notificaciones, qué sonido tienen y si se muestran completas en la pantalla de bloqueo.
- [ ] Que al tocar la notificación se abre la convocatoria. Anotar que **no** hay vibración propia ni botones.
- [ ] Qué pasa con la aplicación abierta: aviso a pantalla completa, sonido tras un toque (sin vibración).

## 12. Mantenimiento

- Se agregan módulos nombrables en avisos de actualización en **dos lugares** que deben coincidir (`release_modules()` en la base y
  `_shared/releaseAnnouncement.ts`); `npm run test:release` falla si dejan de coincidir.
- Datos de prueba: se pueden borrar a mano, como dueño de la base y desde el SQL Editor; la API nunca los borra.
- Si el despachador deja de enviar: revisar que existan los secretos de la Edge Function y las claves `project_url` y
  `cron_shared_secret` de `system_settings` (iguales a las de `send-push-system`), que `pg_cron` y `pg_net` estén habilitados y el
  historial de `regional_alert_push_attempts` (columnas `status` y `error_message`: solo códigos, nunca claves).
- El **sistema visual** vive en `frontend/src/styles/`: `tokens.css` (colores de los dos temas, escala tipográfica y de espaciado, capas,
  duraciones), `motion.css` (todo el movimiento y "reducir movimiento"), `utilities.css` (clases `u-*` que reemplazan estilos en
  línea repetidos) y, aparte, `styles.css` (componentes). `npm run test:release` incluye `tokens-check.mjs`, que falla si un par de
  colores deja de cumplir el contraste, si un componente usa un color, un tamaño, un hueco, una capa o una duración escritos a mano, si
  una clase `u-*` no tiene regla o sobra, o si los estilos en línea vuelven a crecer.

## 13. Movimiento visual y tema oscuro

**Movimiento.** Un sistema central (tokens `--dur-*` y `--ease-*` en `frontend/src/styles/tokens.css`; reglas en `frontend/src/styles/motion.css`) rige
todas las animaciones: entrada de pantallas, ventanas y hojas, menús, aviso de alerta, tarjetas del Inicio, estado "presionado" de los botones
y el halo de la alerta roja. Reglas:

- Solo se animan `transform` y `opacity` (no se recalcula el diseño); ningún movimiento retrasa una acción ni tapa un botón.
- Con **"reducir movimiento"** activado en el teléfono o en el navegador, las duraciones pasan a casi cero y desaparecen los halos:
  la interfaz queda completa, solo estática (hay una prueba que lo comprueba).
- **Progreso honesto**: la barra de actividad (`ui/ActivityBar.tsx`) es indeterminada ("preparando…") salvo que exista un avance
  real; nunca se inventan porcentajes. Los botones que disparan una operación se marcan `aria-busy` y se bloquean mientras corre,
  para que una descarga o un envío no se haga dos veces.
- Cerrar sesión muestra "Cerrando sesión…" y, al volver al ingreso, un aviso de que la sesión se cerró.

**Tema oscuro.** Paleta propia en `frontend/src/styles/tokens.css` (no es el tema claro invertido): fondo azul grafito (no negro
puro), tres niveles de superficie (fondo, tarjeta y elevada) que se distinguen entre sí, bordes visibles (`--color-border`,
`--color-border-strong` y `--color-input-border` para los campos), texto en tres jerarquías con contraste AA, enlaces claros, el azul del
botón principal ajustado y el rojo y el amarillo de alerta (`--alert-red`, `--alert-yellow`) con su texto (blanco sobre el rojo, marrón
oscuro sobre el amarillo). El mapa atenúa sus teselas para no deslumbrar. Los estados se midieron en el navegador (reposo, cursor
encima y foco de teclado) en las pantallas principales: texto de 4,5:1 o más, bordes de campos y anillo de foco de 3:1 o más; el borde de
un campo enfocado usa el color del anillo de foco y no el azul del botón. La barra de estado del teléfono toma el color del encabezado del
tema vigente (también en el ingreso) y, durante una alerta, el del nivel. Las pruebas de pantalla corren en claro y oscuro con
accesibilidad automática (axe: sin fallas serias ni críticas).


## 14. Cómo aparece solo el aviso (v1.23.0)

### 14.1 Qué fallaba

En un teléfono, con la aplicación abierta o recién abierta, llegaba el push pero **la pantalla operativa no aparecía sola**: había que
tocar la campanita. La campanita **no era la causa**: las alertas regionales nunca escriben en la bandeja de notificaciones (el
contador de la campanita sale de `my_notifications`; el aviso, de `regional_alert_my_active`), así que son dos caminos separados. El
fallo estaba en el camino del aviso, que no tenía a nadie a cargo:

1. **No había una capa responsable de mostrar la alerta.** La pantalla era solo una consecuencia de un estado que una consulta
   periódica actualizaba cada **45 segundos**, sin más disparadores. Medido con un servidor simulado: con la aplicación abierta y sin
   ningún disparador, el aviso tardaba **42,4 s**; con el mensaje del service worker o al recuperar el foco, **0,3 s**.
2. **Una consulta colgada bloqueaba a todas las demás.** Había una sola consulta en vuelo; si una conexión quedaba muerta tras el
   segundo plano, el resto de los disparadores esperaba hasta el límite de 30 s (medido: 24,7 s).
3. El tiempo real (Realtime) se suscribía una vez y **no se reintentaba** si el canal se caía.
4. La pantalla se **suprimía en toda la ruta** `/alertas-regionales/<id>`, y la notificación abre justamente esa ruta: se llegaba a
   una pantalla exenta del aviso.
5. Los errores se tragaban: no había forma de ver que los datos estaban viejos o sin conexión.

No se pudo observar el caso exacto del teléfono del usuario en laboratorio; lo anterior son las causas **demostrables** en el código y
con el servidor simulado.

### 14.2 La puerta global (`RegionalAlertGate`)

Una sola pieza, montada una vez en la raíz de la aplicación autenticada (`App.tsx`, dentro del proveedor de alertas, por encima de
todas las rutas). **No depende de la campanita, del Inicio ni de ninguna ruta**: ni el encabezado, ni `PanelPage`, ni la bandeja de
notificaciones la importan (hay pruebas que lo comprueban). Reglas (`lib/alertGate.ts`, función pura con sus pruebas):

- Solo cuentan las alertas que **piden acción**: pendiente o sin respuesta sin confirmar, o el retorno de una unidad que se
  desplazaba. No se muestra lo confirmado, levantado, finalizado o archivado, ni se reabre lo que ya se atendió.
- **Orden**: primero la roja y después la amarilla; a igual nivel, la **real** antes que el simulacro; luego la más antigua. Las demás
  quedan a un toque en "Otras alertas".
- La **roja no se posterga**. La amarilla se puede ocultar **un minuto** en esa pantalla; el aviso del sistema sigue repitiéndose.
- Si la persona ya está en la consola de **esa** convocatoria porque la abrió a propósito (desde "Otras alertas" o "Abrir la
  convocatoria"), no se vuelve a tapar; al entrar por la notificación **sí** se muestra primero.
- Al ingresar desde un enlace de una notificación se conserva la ruta: después de confirmar se llega a esa convocatoria.
- Mientras está visible, el contenido de atrás queda bloqueado (`inert`), se ocupa todo el alto con áreas seguras (`100dvh`) y la acción
  principal queda fija abajo (en horizontal, a un costado). El indicador "Actualizado hace…" y el aviso de falta de conexión viven en
  el encabezado de la pantalla, sin mover la acción.

### 14.3 Cuándo se consulta

El proveedor (`RegionalAlertsProvider`) vuelve a preguntar a la base ante **cualquiera** de estos disparadores, sin esperar el ciclo:

| Disparador | Latencia medida (servidor simulado) |
|---|---|
| Montaje de la aplicación y ingreso / recuperación de sesión | inmediata |
| Volver del segundo plano (`visibilitychange`, `pageshow`, `resume`) y recuperar el foco | ≈ 0,3 s |
| Recuperar la conexión (`online`) | inmediata |
| Mensaje del service worker al llegar un push (`regional-alert-push`) o al tocar la notificación (`siger-open-url`) | ≈ 0,3 s; reintenta a 1,5, 4 y 9 s si la consulta aún no trae esa alerta |
| Realtime (con 250 ms de agrupación) | inmediata |
| Respaldo periódico | cada **8 s** si hay algo que atender, **30 s** con Realtime sano, **12 s** con Realtime caído |

Además: una consulta que tarda más de **6 s** (2,5 s si el disparador es urgente) se da por colgada y **no bloquea** a las demás; los
resultados viejos nunca pisan a los nuevos; Realtime se vuelve a suscribir con espera creciente (2, 5, 10, 20 y 30 s) y consulta al
reconectar; y el estado de la conexión (`ok`, `degraded`, `offline`) y la hora de la última actualización se muestran, no se ocultan.

### 14.4 Qué pasa en cada situación

| Situación | Qué ocurre | Quién lo controla |
|---|---|---|
| Aplicación **abierta y visible** | La puerta muestra la pantalla operativa sola, con sirena propia (tras un primer toque) y vibración donde el navegador la permite. | SIGER4 |
| **Recién abierta** (también desde la notificación) | Consulta de inmediato; si hay una alerta que atender, la muestra antes que cualquier pantalla común. | SIGER4 |
| **Segundo plano** | El service worker muestra la notificación y avisa a la ventana; al volver a primer plano se consulta de inmediato. | SIGER4 + sistema |
| **Cerrada o teléfono bloqueado** | Solo una **notificación del sistema** (`ALERTA ROJA`, `ALERTA AMARILLA`, `SIMULACRO · ALERTA …`), que se repite cada 60 s hasta confirmar, con el sonido del canal que el sistema asigne. Al tocarla se abre la convocatoria y la puerta muestra la pantalla. | Sistema operativo |

### 14.5 Sonido y diagnóstico

- **Sonido del sistema** (aplicación cerrada o en segundo plano): lo reproduce el sistema con el canal de notificaciones; SIGER4 no lo
  puede cambiar ni subir.
- **Sonido dentro de la aplicación** (pantalla visible): es un complemento con volumen **multimedia**; se corta al confirmar o al
  levantarse la alerta, no se reinicia en cada actualización, necesita un primer toque (el navegador lo exige) y se puede apagar en
  *Mi perfil y ajustes → Recepción de alertas* (la vibración respeta además "reducir movimiento").
- **Diagnóstico de recepción** (*Mi perfil y ajustes*, solo con acceso al módulo): permiso de notificaciones, avisos con la aplicación
  cerrada (suscripción push activa), estado de las alertas en esta pantalla (conexión y última actualización), última notificación
  recibida **en este aparato** y sonido interno, más una guía para Android. **SIGER4 no puede cambiar el volumen ni saltarse el modo
  silencio o No molestar**, y el diagnóstico lo dice.

### 14.6 Qué sigue dependiendo del teléfono

Siguen sin poder garantizarse desde una PWA: una pantalla propia sobre el bloqueo, un sonido de canal propio, saltar el silencio o No
molestar, o abrirse sola con la aplicación cerrada. Lo que sí puede lograr una aplicación Android receptora y a qué costo está en
[`alertas-regionales-app-android.md`](alertas-regionales-app-android.md); **no se implementó**: la recomendación es decidirlo con los
resultados de la prueba física de la sección 11.

## 15. Qué cambia en la v1.24.0 (la pantalla no depende de nada más que de la consulta)

La 1.23.0 ya hacía aparecer sola la pantalla operativa. La 1.24.0 corrige tres causas que podían dejarla sin aparecer en un teléfono
real y agrega un diagnóstico para saber cuál es. Sin migraciones ni Edge Functions.

### 15.1 Qué se encontró

| Causa | Efecto | Qué se hizo |
|---|---|---|
| Las consultas de lectura no tenían **tiempo límite** | Con una conexión muerta tras el segundo plano, la consulta quedaba colgada y la pantalla no se actualizaba | Las tres lecturas (`regional_alert_access`, `regional_alert_my_active`, la lista) se cortan a los **15 s** (`ALERT_READ_TIMEOUT_MS`) y se reintentan; las escrituras no se tocan |
| Un solo error transitorio de "módulo no disponible" (`PGRST202`/`42883`, por ejemplo durante un despliegue) desactivaba **para siempre** la consulta periódica, los disparadores de segundo plano y el mensaje del service worker | La pantalla no volvía a aparecer hasta cerrar la aplicación | Ya no es permanente: se reintenta cada 60 s (cada 5 s ante un disparador urgente) y el primer éxito lo reactiva |
| Modelo de actualización de la PWA (`registerType: 'prompt'`) | Un teléfono seguía con la versión **anterior** de la aplicación (sin puerta global) hasta tocar "Actualizar ahora" | Se busca una versión nueva al volver a primer plano, al recuperar el foco y la conexión (como máximo cada 60 s) y, **solo en el arranque en frío y sin que la persona haya tocado nada**, se aplica sola (con un freno de 2 minutos contra bucles). Nunca recarga una aplicación en uso ni con una alerta a la vista |

**Límite honesto:** el caso exacto de un teléfono concreto no se pudo reproducir en laboratorio; lo anterior son las causas
demostrables en el código y con el servidor simulado. La prueba física de 15.4 es la que lo confirma.

### 15.2 Diagnóstico técnico

En *Mi perfil y ajustes → Recepción de alertas*, solo para Informática y Coordinación (quien puede controlar el módulo), un bloque
plegable «Detalle técnico» muestra 14 datos de este aparato, sin ningún secreto ni dato personal: versión de la aplicación contra la
publicada (`/version.json`), service worker (activo / esperando), permiso de notificaciones, suscripción de avisos, perfil y alcance,
si es receptor de alguna estación, última consulta (hora y duración), consultas hechas y descartadas, consulta pendiente, último
mensaje del service worker, estado de Realtime, estado del módulo, último error (texto corto) y **la decisión de la puerta** (por
qué muestra o no muestra la pantalla). Tiene los botones «Buscar versión nueva» y «Actualizar ahora». Código: `lib/alertDiagnostics.ts`
(almacén en memoria, no persiste) y `AlertReceptionTechnical.tsx`.

### 15.3 Qué puede y qué no puede hacer una PWA (sin cambios)

No se promete que se abra sola con la aplicación cerrada, ni saltar el silencio o No molestar, ni mostrar HTML sobre la pantalla de
bloqueo, ni reproducir un sonido propio por el canal de la notificación (ver sección 9). Con la aplicación abierta o en segundo plano
la pantalla aparece sola; cerrada, es la notificación del sistema.

### 15.4 Lista física para la 1.24.0 (con un simulacro rápido, un solo cuartel de prueba)

Anotar modelo, versión del sistema y demora en segundos.

- [ ] **Actualización**: con la 1.23.0 instalada, publicar la 1.24.0 y abrir la PWA: que el aviso de actualización aparece o que, tras
      cerrar y abrir, queda la versión nueva (*Detalle técnico → Versión de la aplicación* debe coincidir con la publicada).
- [ ] Aplicación **abierta** en una pantalla común: que la pantalla operativa aparece sola; anotar la demora.
- [ ] Aplicación en **segundo plano** y luego **cerrada**: notificación, y al tocarla, pantalla operativa y confirmación de un toque.
- [ ] Rojo y amarillo, y simulacro con su leyenda; varias alertas a la vez (primero la roja).
- [ ] Sin conexión (modo avión) con la alerta a la vista y al volver la red.
- [ ] *Detalle técnico*: que cada dato coincide con lo que pasa (permiso, suscripción, Realtime, última consulta, decisión).
- [ ] Con **Animaciones apagadas** (ingreso o ajustes): que la pantalla de la alerta aparece igual y el sonido y la confirmación no
      cambian.
- [ ] Ingreso con clave estando una alerta activa: que **no** se ve la pantalla del logo y se llega a la alerta.
