# Pruebas de pantalla (tests/frontend/ui)

Recorren la aplicación como lo haría cada variante de rol, en celular y en escritorio, en claro y en oscuro, y fallan si
una pantalla se rompe. **No usan ningún servidor real**: todo el tráfico a Supabase lo contesta un backend simulado, con datos
ficticios, dentro del navegador (`mock-supabase/`). No se corren en el build ni en Vercel: son una verificación manual antes de
subir cambios de interfaz.

## Qué comprueban

Por cada variante de rol, pantalla, ancho y tema:

| Control | Falla si |
|---|---|
| La pantalla abre | no carga, o queda en blanco |
| Sin desplazamiento horizontal | la página o el contenido principal son más anchos que la ventana (una tabla puede ser más ancha dentro de su propio contenedor) |
| Textos dentro de su lugar | un texto se sale del borde de su botón, etiqueta o insignia, o el título del encabezado se corta con puntos suspensivos |
| Accesibilidad (axe-core, WCAG 2.0 y 2.1 A y AA) | hay una falla de gravedad seria o crítica, contraste incluido |
| Título | la pantalla no tiene `<h1>` o tiene más de uno |
| Tamaño táctil (celular y tablet, hasta 768 px) | un control mide menos de 40 px de alto o de ancho (se exceptúan los que agrandan su área de toque sin cambiar el diseño: marcadores del mapa, logo y foto del encabezado) |

Que una variante de rol vea "No tenés permiso" en una pantalla no es una falla: estas pruebas miran la interfaz, no los
permisos. La seguridad real está en la base (RLS), que se prueba con las suites SQL.

## Cómo correrlas

Hace falta Node 20 o más y Google Chrome instalado (se usa el navegador del sistema; no se descarga ninguno). Si Chrome está en
otro lugar: `CHROME_PATH="C:\ruta\chrome.exe" npm run test:ui`.

```
npm run test:ui                         # corto: 4 variantes de rol, celular claro (360) y escritorio oscuro (1366)
npm run test:ui -- --full               # las 16 variantes, 6 anchos, claro y oscuro (lleva horas)
npm run test:ui -- --personas informatica,invitado --viewports 320,360 --themes dark
npm run test:ui -- --routes calendario,mapa
npm run test:ui -- --noaxe              # sin accesibilidad (más rápido)
npm run test:ui -- --url http://localhost:5173   # app ya levantada CONTRA EL SIMULADO
```

`npm run test:frontend` es el mismo recorrido y acepta las mismas opciones (`npm run test:frontend -- --full`).

El comando levanta Vite en el puerto 5199 apuntando al simulado (`VITE_SUPABASE_URL=https://mock.supabase.local`) y lo apaga
al terminar. Si ese puerto está ocupado, se detiene sin tocar nada: nunca se reutiliza un servidor que pudiera estar
conectado a la base real. Termina con código 1 si hay alguna falla, y lista cada una (variante · pantalla · ancho · tema).

Variantes de rol: `informatica`, `integrante`, `sec_regional`, `presidente_cd`, `jefe_cuerpo`, `usuario_carga`,
`sec_comision`, `invitado`, `director_escuela`, `instructor`, `coord_escuela`, `sec_escuela`, `coord_depto`,
`miembro_depto`, `varios_roles`, `sin_rol` y, de Alertas Regionales, `coordinador_regional`, `receptor_alerta` y `receptor_roja` (ver `personas.mjs`; estas tres solo recorren las pantallas donde el módulo cambia lo que ven). Anchos: 320, 360, 390, 768, 1366, 1920. Además de estas variantes, cada ancho y tema recorre las **pantallas de acceso**: el ingreso sin sesión y el cambio de contraseña con una cuenta marcada para cambiarla (con sesión, `/login` lleva al Inicio, y sin la marca `/cambiar-password` también).

## Qué hay adentro

- `check.mjs`: el recorrido y los controles.
- `personas.mjs`: las variantes de rol y las pantallas (con ids reales del simulado).
- `alerts-flow.mjs` (`npm run test:alerts`): recorridos de Alertas Regionales paso a paso (aviso amarillo y rojo a pantalla completa, ficha, salida y retorno, consola con llamada, WhatsApp y contacto, formulario de convocatoria a pantalla completa con teclado abierto, simulacro rápido, tarjeta del Inicio, dos convocatorias a la vez, ingreso que vuelve a la convocatoria, descarga del informe en PDF y CSV y rol sin acceso) en 320×568, 360×800, 390×844 y escritorio, claro y oscuro. Con `ALERTS_DEBUG=1` agrega lo que la pantalla mostraba al fallar, con `ALERTS_SHOTS=<carpeta>` guarda una captura de cada falla y con `ALERTS_VIEWS="320:light,390:dark"` repite solo esas vistas.
- `shell-flow.mjs` (`npm run test:shell`): el armazón cuando el contenido llega después de montarse. Título del encabezado que nunca se corta (320, 360 y 390 px, dos pasadas cada una para ver que la decisión no alterna), ítem activo del menú lateral a la vista (1366×768, 1366×600 y 1920×1080), esqueletos de carga en las listas (con demora controlada de las respuestas), clases `u-*` con su regla y barra de estado del teléfono (`theme-color`) que acompaña al tema. Desde la 1.24.0 también recorre el menú de escritorio (columna de íconos que se expande: 200 ms al abrir, 90 ms de espera y cierre, cancelación, foco del teclado, Escape, toque en pantallas táctiles, sin desplazar el contenido), la barra inferior del celular por perfil, el panel lateral de detalle de Cuarteles y Usuarios (y el regreso al elemento en el celular) y los estados de error de carga (Escuela y la ficha de cuartel). `SHELL_ONLY=encabezado,menu,rail,bottom,detalle,errores,esqueleto,utilidades,barra` corre solo esas partes.
- `motion-flow.mjs` (`npm run test:motion`): las reglas de `styles/motion.css` medidas en el navegador con las animaciones vivas (`document.getAnimations()`): bucles solo en alertas y cargas, animaciones finitas de 420 ms o menos con solo `transform` y `opacity`, respuesta al presionar un botón, sacudida única de un campo con error y "reducir movimiento". Desde la 1.24.0 suma el realce de botones con mouse (sube 2 px, crece como máximo 1,035 y no cambia el tamaño real), el interruptor «Animaciones» y el ingreso (válido e inválido, doble envío, pantalla del logo una sola vez, sesión restaurada, entrada desde una notificación y con una alerta prioritaria).
- `mock-supabase/`: el Supabase simulado. `fixtures.mjs` son los datos ficticios; `mock.mjs`, `mock70.mjs`, `mock71.mjs` y `mock80.mjs` (Alertas Regionales: convocatorias, cuarteles, ficha, informes) contestan
  REST, RPC, Auth y Storage con las reglas de visibilidad de cada rol que necesitan las pantallas.

## Dependencias de desarrollo

- `playwright-core`: maneja el Chrome instalado. Sin esto no se pueden medir anchos, foco ni tamaños reales.
- `axe-core`: el verificador de accesibilidad estándar (el mismo motor de Lighthouse y de las herramientas de los
  navegadores).

Ninguna de las dos entra en el sitio publicado.

## Cuando una pantalla nueva necesita datos

Si una pantalla nueva consulta una tabla o una función que el simulado no conoce, devuelve una lista vacía y la prueba lo
muestra como una pantalla vacía, no como una falla. Para probarla con datos, sumá las filas en `mock-supabase/fixtures.mjs` y, si
hace falta una función nueva, su respuesta en `mock-supabase/mock.mjs`.
