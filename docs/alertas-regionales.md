# Alertas Regionales (Alerta y Movilización Regional)

Documento funcional y técnico del módulo, versión 1.21.0 (migraciones 0123 a 0129). Cómo se despliega, qué correr y en qué
orden está en la sección 78 de `DEPLOYMENT.md`. Este archivo explica **qué hace el módulo, quién puede qué, cómo funcionan los
avisos y dónde están sus límites**.

## 1. Qué es y qué no es

La Coordinación Regional convoca a uno o varios cuarteles de su Regional por **alerta amarilla** (prepararse e informar los
recursos que podrían salir) o **alerta roja** (movilizarse). Cada cuartel confirma la recepción, informa sus recursos en una
ficha y, si es roja, marca la salida y el retorno. Todo queda registrado con persona, cuartel y hora del servidor, y al terminar
cada convocatoria queda un informe que no se borra.

**No es:**

- Un rastreador. No hay GPS ni seguimiento en tiempo real de personas o móviles: solo coordenadas **escritas** de un punto de
  referencia, que se muestran como dato.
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

Cuartel que solicita, descripción de lo que ocurre (obligatoria), colaboración necesaria, punto de referencia, coordenadas
(opcionales), enlace de ubicación (solo `http`/`https`), instrucciones generales, y, para la roja, una instrucción adicional.
Fecha y hora, quién la creó y si es **real** o **simulacro** los pone el servidor.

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

### 7.2 Avisos (Edge Function y service worker)

- **`dispatch-regional-alerts`** (Edge Function, `--no-verify-jwt`): toma avisos de la cola de a tandas (`FOR UPDATE SKIP LOCKED`,
  sin pisarse con otra copia), los manda por Web Push y registra cómo salió cada uno. Reintenta hasta 3 veces. Autoriza con el
  encabezado `x-cron-secret` (el mismo mecanismo seguro que `send-push-system`); el acuse del dispositivo usa un token de un
  solo uso y no lleva secreto.
- **`pg_cron`** corre `regional_alerts_run()` cada 15 segundos (cada minuto si la versión de `pg_cron` no admite segundos) y
  `pg_net` despierta a la función cuando hay avisos en cola. **No depende de que alguien tenga la aplicación abierta.**
- **`send-push-system` no se tocó**: el aviso de una alerta es otro canal, con su propia repetición.
- **Service worker (`frontend/src/sw.ts`)**: muestra la notificación (`requireInteraction`, vibración, etiqueta por cuartel con
  reemplazo), manda el acuse al despachador y avisa a las ventanas abiertas para que muestren la pantalla completa.

**Tres cosas distintas, que la base guarda por separado y la interfaz nunca confunde:**

1. **Enviado**: el servicio push aceptó el mensaje.
2. **Procesado por el dispositivo**: el service worker recibió y mostró la notificación (acuse).
3. **Confirmado por una persona**: alguien abrió la alerta y confirmó (con nombre y hora).

Solo la tercera cuenta como "cuartel informado". Un push enviado no significa que alguien lo haya visto.

### 7.3 Interfaz

| Ruta | Para qué |
|---|---|
| `/alertas-regionales` | Activas, Historial y Simulacros. |
| `/alertas-regionales/nueva` | Crear una convocatoria (`?tipo=simulacro` para un simulacro). |
| `/alertas-regionales/:id` | Consola de la Coordinación o respuesta del cuartel (la base decide cuál corresponde). |
| `/alertas-regionales/:id/informe` | Informe, con descarga PDF y CSV. |
| `/alertas-regionales/configuracion` | Receptores por cuartel y delegados (solo autoridad). |
| `/alertas-regionales/informes` | Solicitudes y permisos de informes (autoridad) o historial propio (cuarteles). |

Además: el **indicador del encabezado**, el **bloque fijo en Inicio** y el **aviso a pantalla completa** (rojo: no se puede
postergar ni cerrar con Escape; amarillo: se puede ocultar un minuto en esa pantalla, pero el aviso por notificación sigue
repitiéndose hasta que alguien confirme). La pantalla se mantiene al día con Realtime y una consulta periódica de respaldo.

## 8. Qué ve cada pantalla de la configuración

- **Receptores por cuartel**: lista de los cuarteles con sus receptores, móviles operativos y teléfono; se editan con un selector
  de personas (del cuartel o del directorio de la Regional).
- **Delegados**: personas autorizadas por el Coordinador, con quién las autorizó, cuándo y nota; las revocadas quedan en
  "Autorizaciones anteriores".

## 9. Límites de una PWA (lo que el módulo NO puede prometer)

SIGER4 es una aplicación web instalable (PWA), no una aplicación nativa. Por eso:

- **No puede saltarse el modo silencio ni "No molestar"** del teléfono, ni el ahorro de batería: si el sistema operativo
  silencia o retrasa las notificaciones, la aplicación no puede evitarlo.
- **No puede abrirse sola** ni forzar la pantalla completa con la aplicación cerrada o el teléfono bloqueado: la notificación
  aparece y hay que tocarla. La **pantalla completa con sonido** funciona **con la aplicación abierta**.
- **El sonido propio de la alerta** (sirena) solo suena con la aplicación abierta y **después de un toque en la pantalla** (los
  navegadores bloquean el audio sin una acción de la persona; la pantalla avisa cuando falta ese toque). Con la aplicación
  cerrada suena el sonido de notificación del sistema, que SIGER4 no controla.
- **Cada navegador y cada fabricante se comportan distinto** (Chrome en Android es el caso previsto, todavía sin probar en un aparato físico; en iPhone el push solo
  funciona con la aplicación instalada en la pantalla de inicio y con limitaciones propias de Apple).
- **Por eso no se confía en un solo canal.** Además del push, el módulo detecta la falta de respuesta a los 5 minutos y empuja a
  la Coordinación a **llamar y registrar el contacto**. La confirmación humana, no el envío, es lo que cuenta.
- Las pruebas físicas en teléfonos reales **no están hechas** (sección 11): todo lo anterior se verificó con emulación y con
  servidores simulados, no con aparatos.

## 10. Pruebas automáticas

| Qué | Comando | Qué cubre |
|---|---|---|
| Base de datos local (PostgreSQL 16) | `npm run test:db` | Migraciones desde cero, 219 comprobaciones del módulo (permisos, estados, reglas, informes, reaplicación), auditoría de seguridad y **51 comprobaciones de concurrencia** (dos personas a la vez). |
| Avisos y contrato de versión | `npm run test:release` | Contrato del push, despachador contra un Web Push y un Supabase simulados (88 comprobaciones), coincidencia de módulos con la base. |
| Pantallas | `npm run test:ui` | Todas las pantallas del módulo y las variantes de rol, en celular (320 y 360) y escritorio, claro y oscuro: sin desborde, accesibilidad, un `<h1>`, controles táctiles de 40 px. |
| Recorridos del módulo | `npm run test:alerts` | Aviso amarillo (sin "no puedo", pantalla de atrás bloqueada, ficha incompleta no se envía, envío y bloqueo), aviso rojo (no se posterga, Escape no lo cierra, salida sin ficha rechazada, retorno), consola (llamada, WhatsApp y registro de contacto), simulacro con leyenda, **descarga real del informe en PDF y CSV** y rol sin acceso. |
| Seguridad del repositorio | `npm run security:check` | Controles estáticos de la base, funciones y secretos. |

Los servidores simulados (`tests/frontend/ui/mock-supabase`) son **evidencia de pantalla**, no de seguridad: la seguridad real se
prueba contra una base de verdad (`tests/backend/db`).

## 11. Lista de pruebas físicas pendientes (Android)

Estas pruebas **no se hicieron**: se anotan para hacerlas antes de depender del módulo en una emergencia real.

- [ ] Instalar la PWA en un Android real (Chrome) y activar las notificaciones desde *Mi perfil y ajustes*.
- [ ] Con la aplicación **abierta**: emitir una amarilla de prueba (simulacro) y comprobar pantalla completa, sonido (tras un toque)
      y vibración; confirmar y verificar que las repeticiones se cortan.
- [ ] Con la aplicación **en segundo plano** y con el teléfono **bloqueado**: comprobar que llega la notificación, su sonido y
      que al tocarla se abre la convocatoria.
- [ ] Con la aplicación **cerrada del todo** (deslizada de recientes): comprobar si llega y con cuánta demora.
- [ ] Con **No molestar** y con **ahorro de batería**: anotar qué pasa (el módulo no puede evitarlo).
- [ ] Repetición cada 60 s durante varios minutos y **"Sin respuesta" a los 5 minutos**; que la Coordinación vea el aviso crítico.
- [ ] Alerta roja directa: ficha rápida, salida y retorno, con la pantalla a 320 px de ancho.
- [ ] Sin conexión durante el llenado de la ficha: que no se pierda lo escrito y que se guarde al volver.
- [ ] Dos teléfonos de un mismo cuartel: que al confirmar uno se corten las repeticiones del otro.
- [ ] Llamar y escribir por WhatsApp desde los botones de la consola.
- [ ] Un iPhone con la aplicación instalada, para dejar documentado qué se puede y qué no.

## 12. Mantenimiento

- Se agregan módulos nombrables en avisos de actualización en **dos lugares** que deben coincidir (`release_modules()` en la base y
  `_shared/releaseAnnouncement.ts`); `npm run test:release` falla si dejan de coincidir.
- Datos de prueba: se pueden borrar a mano, como dueño de la base y desde el SQL Editor; la API nunca los borra.
- Si el despachador deja de enviar: revisar que existan los secretos de la Edge Function y las claves `project_url` y
  `cron_shared_secret` de `system_settings` (iguales a las de `send-push-system`), que `pg_cron` y `pg_net` estén habilitados y el
  historial de `regional_alert_push_attempts` (columnas `status` y `error_message`: solo códigos, nunca claves).
