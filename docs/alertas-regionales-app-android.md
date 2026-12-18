# Alertas Regionales: informe sobre una aplicación receptora para Android

**Estado: informe para decidir. No se implementó nada de esto.** Alertas Regionales funciona hoy como PWA (la aplicación
instalada desde el navegador). Este documento explica qué límites de la PWA no se pueden resolver desde SIGER4 y qué
costaría una aplicación Android aparte que solo reciba alertas, para que la Regional decida con datos después de la prueba
física de la versión 1.24.0 (lista en la sección 15.4 de `alertas-regionales.md`).

## 1. Qué no puede hacer una PWA (y por eso se plantea esto)

| Con la aplicación… | Qué hace hoy SIGER4 | Qué no puede garantizar |
|---|---|---|
| **Abierta y a la vista** | Muestra sola la pantalla operativa a pantalla completa, con sonido (volumen de multimedia) y vibración donde el navegador lo permite. | Que el sonido suene si el teléfono está en silencio o si la persona nunca tocó la pantalla en esa sesión. |
| **En segundo plano o cerrada** | El servicio de notificaciones del sistema muestra un aviso persistente, que se renueva cada 60 s hasta confirmar, con el sonido y la vibración del canal que Android le asigna. Tocarlo abre SIGER4 en la convocatoria. | Que el aviso tenga un sonido propio y distinto al resto, que atraviese "No molestar" o el modo silencio, o que muestre una pantalla propia sobre el bloqueo. Que se abra sola. |
| **Teléfono bloqueado** | El aviso aparece en la pantalla de bloqueo según los ajustes del teléfono. | Una pantalla completa personalizada sobre el bloqueo. |

La PWA hereda el canal de notificaciones que Android crea para el navegador: SIGER4 no puede elegir su sonido ni su
importancia, y la persona puede cambiarlos desde los ajustes del teléfono.

## 2. Qué necesitaría una aplicación Android receptora

Una aplicación nativa pequeña, con una sola función: recibir el aviso, mostrarlo con prioridad máxima y llevar a SIGER4 (o a su
pantalla de confirmación) para confirmar.

- **Notificaciones de alta prioridad.** Mensajes de prioridad alta por el servicio de mensajería de Google (FCM), distintos del Web
  Push que se usa hoy. El servidor enviaría a los dos canales.
- **Canales de notificación propios.** Uno para alerta roja, otro para amarilla, otro para simulacros y otro para avisos
  informativos, con importancia alta y sonido propio. El sonido y la importancia de un canal se fijan al crearlo: después solo los
  cambia la persona desde los ajustes del teléfono.
- **Pantalla sobre el bloqueo.** Un aviso con intención de pantalla completa (`fullScreenIntent`) que encienda la pantalla y se
  muestre sobre el bloqueo. Es un **permiso especial**: desde Android 14 no se concede por defecto a aplicaciones que no son de
  llamadas o alarmas y la persona puede tener que habilitarlo a mano; además la tienda de aplicaciones restringe su uso.
- **Permisos especiales y ajustes del aparato.** Notificaciones (Android 13 en adelante), pantalla completa, exclusión de la
  optimización de batería y, si se quisiera pasar "No molestar", el acceso especial a esa política (cada persona lo concede
  explícitamente; no es recomendable pedirlo salvo que la Regional lo decida).
- **Restricciones de Android 14 y posteriores.** Límites a los servicios en primer plano, a las alarmas exactas y a la pantalla
  completa. Cada versión de Android puede endurecerlos: la aplicación tendría que adaptarse cada año.
- **Instalación.** Sin publicarla en la tienda: instalación privada con un archivo APK firmado por la Regional (hay que habilitar
  el origen desconocido en cada teléfono, y las actualizaciones son manuales o por un sistema de administración de equipos).
  Publicándola en la tienda (prueba interna o cerrada) hay que cumplir sus políticas, en particular las de pantalla completa.
- **Servidor.** Una tabla para registrar los aparatos (nuevas migraciones), una función que envíe por FCM además de Web Push y un
  secreto de servidor para ese servicio. La confirmación, la repetición cada 60 s, los permisos y el registro de auditoría **no
  cambian**: siguen en la base de datos y la aplicación solo sería otro receptor.

## 3. Convivencia con la PWA

- Los dos canales recibirían el mismo aviso. Para no duplicarlo, cada aparato registraría si tiene la aplicación nativa y el
  servidor dejaría de enviarle Web Push, o se usaría un identificador común (`tag` / `collapse_key`) para que uno reemplace al otro.
- La confirmación es idempotente en el servidor: confirmar desde cualquiera de las dos deja el aviso de la otra sin efecto (ya se
  cierran los avisos pendientes cuando la alerta se atiende).
- La PWA seguiría siendo necesaria para todo lo demás (ficha de recursos, consola de Coordinación, informes).

## 4. Riesgos por fabricante

Los fabricantes agregan ahorro de batería y gestión de aplicaciones propios que pueden demorar o descartar avisos aun con todos
los permisos de Android concedidos. No se puede asegurar el comportamiento sin probar en los teléfonos reales de la Regional.

- **Xiaomi (MIUI / HyperOS):** inicio automático desactivado por defecto, ahorro de batería agresivo, permiso aparte para mostrar
  en la pantalla de bloqueo y para los avisos flotantes.
- **Samsung (One UI):** aplicaciones "en suspensión" o "en suspensión profunda" que dejan de recibir mensajes si no se abren, y
  optimización de batería por aplicación.
- **Motorola:** más cercano a Android estándar, con un ahorro de batería adaptable que conviene excluir.

## 5. Alternativas sin aplicación nativa (ya posibles con la PWA)

- Configurar cada teléfono de receptor una sola vez: instalar SIGER4 como aplicación, permitir sus notificaciones, ponerlas en
  importancia alta con sonido y vibración (ajustes del teléfono → aplicaciones → SIGER4 → notificaciones) y permitirlas en la
  pantalla de bloqueo. El diagnóstico de **Mi perfil y ajustes** muestra el estado y guía esos pasos.
- Agregar a SIGER4 como excepción en "No molestar" en los teléfonos donde la Regional lo decida.
- Mantener, además, el contacto humano de la Coordinación (llamada o WhatsApp) para los cuarteles que no confirman: ya está en la
  consola de convocatorias.

## 6. Cómo decidir

La aplicación nativa tiene sentido si la prueba física de la versión 1.24.0 muestra, en los teléfonos reales, que la notificación
de la PWA no alcanza (no suena lo suficiente, se pierde con el teléfono bloqueado o en suspensión) **y** la Regional acepta:

1. instalar y mantener una aplicación más (una cuenta de desarrollador si va a la tienda, o la instalación privada y sus
   actualizaciones manuales);
2. que cada versión nueva de Android pueda obligar a revisarla;
3. que siga sin poder asegurarse el sonido por encima del silencio del teléfono.

Preguntas para la prueba física: ¿llegó el aviso con la aplicación cerrada y el teléfono bloqueado? ¿cuántos segundos tardó? ¿sonó y
vibró? ¿se repitió cada 60 s? ¿qué hizo el teléfono con "No molestar"? ¿cuál es la marca y versión de Android de cada receptor?

Hasta tener esas respuestas, se recomienda **no iniciar** el desarrollo nativo.
