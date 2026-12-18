# Sistema visual de SIGER4

Cómo se ve y cómo se mueve la aplicación, y dónde se cambia cada cosa. Vigente desde la versión 1.23.0 y ampliado en la 1.24.0. El registro de lo
que cambió y de las pruebas está en las secciones 80 y 81 de `DEPLOYMENT.md`.

## 1. Dirección

Institucional, técnica y sobria. Lo que se busca es que alguien con las manos ocupadas, de noche o con el sol de frente, encuentre
rápido lo importante:

- **Un solo color de acción**: el azul institucional del logo, con un acento **celeste** (`--color-sky`) para lo que se señala o
  se está tocando (borde y realce al apuntar, fila abierta, indicador de la pantalla actual en el menú). Superficies sólidas de tono frío.
- **El color significa algo**: rojo solo para peligro, acciones destructivas y alertas reales; ámbar para preparación o advertencia;
  verde para confirmación. Ningún color se usa de adorno.
- **Tarjetas separadas por borde, no por sombra.** Las sombras quedan para lo que flota (ventanas, menús, menú lateral).
- **Radios moderados** (4, 6 y 8 px), sin degradados, sin emojis, sin íconos decorativos, sin animaciones permanentes sobre el
  contenido común. El **vidrio** (translucidez con desenfoque) existe solo donde algo flota sobre el contenido: el menú lateral
  expandido y los diálogos; con un respaldo sólido (ver 5).
- **El movimiento comunica estado**: algo apareció, algo se está haciendo, algo pide atención. Si no comunica eso, no se mueve.

## 2. Dónde está cada cosa

| Archivo | Qué guarda |
|---|---|
| `frontend/src/styles/tokens.css` | **Única fuente** de colores (claro y oscuro), tipografía, espaciado, formas, sombras, capas y tiempos de movimiento. |
| `frontend/src/styles.css` | Los componentes. Solo usan tokens: ningún color, tamaño de letra, hueco, capa ni duración escritos a mano. |
| `frontend/src/styles/motion.css` | Todo el movimiento, el realce de botones con mouse, el interruptor «Animaciones», la pantalla del logo y el modo "reducir movimiento". |
| `frontend/src/styles/navigation.css` | Menú lateral de escritorio (columna de íconos que se expande), barra inferior del celular y el vidrio. |
| `frontend/src/styles/detail-panel.css` | Vista rápida lateral de las listas y la fila abierta. |
| `frontend/src/styles/utilities.css` | Clases `u-*` (margen, alineación, hueco, color de texto) que reemplazan estilos en línea repetidos. |
| `frontend/src/components/ui/` | Piezas compartidas: `SkeletonList`, `FormSheet`, `ActivityBar`, `ConfirmDialog`, `Icon`, `SuccessNotice`, etc. |

Orden de carga (`main.tsx`): `tokens.css`, `styles.css`, `navigation.css`, `detail-panel.css`, `motion.css`, `utilities.css`. Las utilidades van al final y llevan
`!important` a propósito: tienen que ganarle a la regla de un componente igual que antes lo hacía el estilo en línea.

## 3. Tokens

**Tipografía.** `--text-2xs` 11, `--text-xs` 12, `--text-sm` 13, `--text-md` 14, `--text-base` 15, `--text-lg` 16, `--text-xl` 18,
`--text-2xl` 22, `--text-3xl` 28 (px). `--font-sans` es Inter y `--font-mono` JetBrains Mono, con la letra del sistema mientras
cargan.

**Espaciado** (grilla de 4 px): `--space-1` 4, `--space-2` 8, `--space-3` 12, `--space-4` 16, `--space-5` 20, `--space-6` 24,
`--space-8` 32.

**Capas** (`--z-*`), de menor a mayor: botón flotante, encabezado, fondo del menú móvil, menú móvil, hoja de formulario, ventanas,
avisos del sistema y pantalla de alerta (siempre por encima de todo).

**Color.** Cada token existe en los dos temas; el oscuro redefine los mismos nombres, nunca clases propias:

| Familia | Tokens |
|---|---|
| Superficies | `--color-bg-app`, `--color-surface`, `--color-surface-raised`, `--color-surface-subtle`, `--color-surface-hover`, `--color-surface-pressed` |
| Bordes | `--color-border` (tarjetas), `--color-border-strong`, `--color-input-border` (campos: 3:1 contra la superficie) |
| Texto | `--color-text-primary`, `-secondary`, `-muted`, `-disabled` |
| Acción | `--color-primary`, `-hover`, `-soft`, `-soft-text`, `--color-on-primary`, `--color-link` |
| Identidad | `--color-header-*` y `--color-sidebar-*` (encabezado y menú lateral) |
| Acento | `--color-sky` (celeste: `#0b7bb8` en claro, `#6ccaf5` en oscuro; 3:1 o más contra las superficies), `--color-sky-soft`, `--color-hover-glow` |
| Estados | `--color-success`, `-warning`, `-danger`, `-info`, cada uno con `-soft` y `-border` |
| Foco | `--color-focus-ring`, `--color-focus-ring-soft` |
| Alertas | `--alert-red`, `--alert-on-red`, `--alert-yellow`, `--alert-on-yellow` y los velos de las tarjetas |

`npm run test:release` (`tokens-check.mjs`) exige, en los dos temas, que cada par texto/fondo que usa la aplicación cumpla **4,5:1**
(WCAG AA) y que el borde de los campos y el anillo de foco cumplan **3:1**.

## 4. Tema claro y tema oscuro

- Es una **elección manual** de la persona (botón del encabezado): nunca se sigue el modo del sistema. Sin elección, claro.
- **Claro**: fondo gris azulado muy suave, tarjetas blancas, encabezado y menú lateral con el azul institucional (`#284f86`).
- **Oscuro** (desde la 1.24.0): **azul noche**, no negro, con fondos fríos y superficies sólidas. Tres niveles de superficie
  (`#0a1220` fondo, `#111c2f` tarjeta, `#182640` elevada) que se distinguen entre sí; bordes visibles (`#2a3d5e`, `#43597f` y
  `#6f87ab` para campos); texto `#e8eef7`, `#b6c3d6` y `#90a1b9`; el azul de acción se aclara a `#3868b0` para que el blanco encima
  siga cumpliendo 4,5:1; los vínculos y el anillo de foco usan el celeste (`#7cc4f0`, `#6ccaf5`). El encabezado (`#0c1a30`) y el menú
  (`#0d192b`) son un poco más hondos que las tarjetas. El rojo y el amarillo de alerta tienen valores propios (`#cf3427`,
  `#e9ad27`).
- **Mapa**: en oscuro las teselas se atenúan (`filter` sobre `.leaflet-tile-pane`) para que no deslumbren; los colores de los puntos
  de referencia son fijos en ambos temas porque se dibujan sobre teselas claras.
- **Barra de estado del teléfono** (`theme-color`): toma el color del encabezado del tema vigente, también en el ingreso (`hooks/
  useTheme.ts`). Durante una alerta toma el del nivel, y al terminar vuelve al del tema.
- **Foco de un campo**: el borde usa `--color-focus-ring`, no el azul del botón (en oscuro ese azul daba menos de 3:1).

## 5. Componentes unificados

- **Botones** (`.btn`): `.btn-primary`, `.btn-outlined`, `.btn-ghost`, `.btn-danger`, `.btn-icon`, `.btn-block`, `.btn-sm`. Todos con
  alto mínimo táctil, foco visible y respuesta al presionar. Un botón ocupado lleva `aria-busy` y muestra un indicador de giro.
- **Tarjetas**: `.card-solid` (borde, sin sombra), `.card-choice` (tarjeta que se elige; `aria-pressed` la marca, y no solo por color)
  y, para alertas, `.ra-alert-card`.
- **Tarjeta de alerta** (`.ra-alert-card`): superficie sobria con una barra lateral de estado de 8 px; el color de esa barra
  (`--ra-accent`) distingue rojo y amarillo, y el simulacro suma borde punteado y la leyenda fija. El recuadro "Sin confirmar" va
  relleno y la acción es un único botón del color del nivel.
- **Estados de carga**: `SkeletonList` (esqueleto con la forma de la lista y un texto para el lector de pantalla) en todas las
  listas; aparece recién a los 150 ms (`--delay-loading`), así una carga rápida no deja ni un parpadeo. El círculo girando queda para
  acciones puntuales.
- **Avisos y errores**: `.alert` con variantes `.alert-danger`, `.alert-success`, `.alert-warning` y `.alert-info`, y `.field-error`; el campo con `aria-invalid`
  se sacude una vez.
- **Otros**: `.chip`, `.badge-*`, `.tab`, `.search-input` (el foco se ve en su contenedor), `.stepper`, `.row-item`, `.quick-action`,
  `FormSheet` (hoja de formulario a pantalla completa en el celular) y `ActivityBar` (progreso indeterminado; nunca un porcentaje
  inventado).

- **Menú lateral de escritorio** (desde ≥ 900 px): una **columna de íconos de 64 px** (`--sidebar-rail`) que se **expande sobre el
  contenido** a 240 px sin desplazarlo (el panel principal tiene un margen fijo igual a la columna). Con mouse o trackpad
  (`@media (hover: hover) and (pointer: fine)`): abre en 200 ms al entrar el puntero, espera 90 ms al salir y cierra en 160 ms; si el
  puntero vuelve en ese lapso el cierre se cancela y pasar de una opción a otra no cierra. Con el foco del teclado adentro se mantiene
  abierto; Escape lo cierra. En pantallas táctiles (sin puntero fino) un botón lo abre y tocar afuera lo cierra: no depende del
  hover. Cada opción tiene nombre accesible y `title` aunque el texto no se vea; la pantalla actual lleva una barra celeste
  animada; los contadores (Alertas Regionales) son números reales, nunca decorativos. Código: `components/layout/Sidebar.tsx` y
  `lib/sidebarMenu.ts` (reglas puras).
- **Barra inferior del celular** (< 900 px): cuatro destinos con texto, elegidos por prioridad entre los que la persona puede ver
  (Inicio, Alertas, Deptos., Cuarteles, Mapa, Agenda, Escuela, Archivos; en el modo departamento pasan al frente Deptos., Alertas,
  Agenda y Archivos) y **«Más»**, que abre el menú completo; marca la pantalla actual (y «Más» si es otra), mide 44 px o más, respeta
  el área segura y va **dentro de la columna, debajo del contenido y del pie**: no flota, así que no tapa botones ni formularios.
  Se oculta mientras se escribe con el teclado del celular. Código: `components/layout/BottomNav.tsx`.
- **Vista rápida lateral** (`components/ui/DetailPanel.tsx`, `hooks/useListDetail.ts`, `lib/listDetail.ts`): en escritorio con puntero
  fino, un clic en una fila de Cuarteles o Usuarios abre una ficha resumida a la derecha, sin salir de la lista. El enlace de la fila
  sigue siendo un enlace (con Ctrl, Cmd o Mayús, clic del medio o copiar enlace abre la ficha completa); Atrás cierra el panel;
  Escape también y devuelve el foco a la fila; la dirección `?ver=<id>` lo reabre, y una dirección inventada no abre nada. Solo muestra
  datos que la lista ya cargó (los permisos son los de la lista) y las acciones siguen en la ficha completa. En el celular no hay
  panel: la ficha es la pantalla completa de siempre y, al volver, la lista queda posicionada en el elemento de origen.
- **Vidrio**: solo el menú lateral expandido y los diálogos (`.modal`, `.modal-overlay`) usan translucidez con desenfoque
  (`--glass-surface`, `--glass-sidebar`, `--glass-blur`), dentro de `@supports (backdrop-filter …)` y de
  `prefers-reduced-transparency: no-preference`. Sin soporte, o con "reducir transparencia", queda la superficie sólida. No se usa en
  la pantalla de una alerta, el ingreso, filas ni tarjetas.

## 6. Movimiento

Los tiempos salen de `tokens.css` y las reglas de `motion.css`.

| Token | Valor | Para qué |
|---|---|---|
| `--dur-instant` | 100 ms | Respuesta a un toque (presionar, resaltar) |
| `--dur-fast` | 160 ms | Cambios de estado, menús |
| `--dur-normal` | 220 ms | Pantallas, paneles, avisos |
| `--dur-emphasis` | 360 ms | Confirmaciones y cambios importantes |
| `--dur-spin` / `--dur-loop` | 700 ms / 1400 ms | Giro y pulso de los indicadores de carga |
| `--dur-hover` | 140 ms | Realce de botones y tarjetas al apuntar con mouse |
| `--dur-menu-open` / `--dur-menu-close` / `--delay-menu-close` | 200 ms / 160 ms / 90 ms | Menú lateral de escritorio |
| `--dur-splash` | 480 ms | Pantalla del logo tras un ingreso nuevo |

Reglas:

- Solo se animan `transform` y `opacity`; ninguna entrada pasa de 420 ms y ninguna demora una acción ni tapa un botón.
- **Lo único que se mueve en bucle** es lo que pide atención (el halo y el ícono de una alerta activa) o indica trabajo (cargas).
  El contenido común no se mueve solo.
- Los botones, chips y tarjetas elegibles se achican apenas al presionar (`--motion-press`).
- Las entradas de pantalla escalonan el contenido 40 y 80 ms; las ventanas aparecen con una escala leve y las hojas de formulario suben, ambas en `--dur-normal`.
- **Botones con mouse** (solo bajo `@media (hover: hover) and (pointer: fine)`): al apuntar suben 2 px (`--motion-hover-lift`), crecen
  como máximo 1,035 (`--motion-hover-scale`), el borde se vuelve celeste y aparece un resplandor, en 140 ms. Es solo `transform` y sombra:
  el tamaño real del botón nunca cambia, así que nada se corre. Al presionar se achica a 0,97. Con un toque no hay realce.
- **Interruptor «Animaciones»** (`components/ui/MotionSwitch.tsx`, `lib/motionPref.ts`): visible en el ingreso y en *Mi perfil y
  ajustes → Apariencia*; se guarda en el aparato (`siger4-motion`) y `theme-init.js` lo aplica antes del primer dibujo
  (`data-motion="off"` en `<html>`). Apagado equivale a "reducir movimiento" del sistema (mismas reglas, comprobado por
  `tokens-check`): sin desplazamientos, escalas, pulsos, transiciones decorativas, demoras de cierre ni pantalla del logo. El color,
  el texto, el foco y los estados siguen cambiando al instante, y el menú funciona igual. Si el sistema ya pide reducir movimiento, el
  interruptor queda apagado y lo dice.
- **Pantalla del logo** (`components/LoginSplash.tsx`, `lib/loginSplash.ts`): solo después de una **autenticación nueva** (clave o
  passkey), nunca al restaurar una sesión; el logo institucional se amplía y se desvanece en 480 ms **sobre el panel que ya está
  montado** (sin recargar ni demorar la carga), no recibe toques y se omite si hay una alerta prioritaria (también se retira si llega
  una mientras se ve), si se entró desde una notificación o con las animaciones apagadas.
- **Con "reducir movimiento"** (teléfono o navegador): las duraciones y los desplazamientos pasan a casi cero, desaparecen los halos y
  los pulsos, presionar no mueve nada y solo siguen girando, más lento, los indicadores de carga (que dicen que algo está en curso).

## 7. Accesibilidad y adaptación

- Contraste AA en ambos temas (ver 3), foco de teclado visible en todo control y objetivos táctiles de 40 px o más en celular (44 px o
  más en la barra inferior, el interruptor «Animaciones» y los botones del menú).
- Un solo `<h1>` por pantalla, ningún desborde horizontal de 320 px a 1920 px y `100dvh` con áreas seguras en las pantallas
  a pantalla completa.
- El significado nunca depende solo del color: simulacro, nivel de alerta y elección llevan texto, borde o `aria-*`.

## 8. Cómo agregar una pantalla o un componente

1. Usar los componentes y las clases que ya existen; si falta algo, agregarlo en `styles.css` **con tokens**.
2. Para un margen o una alineación suelta, una clase `u-*` existente antes que un estilo en línea (si hace falta una nueva, va en
   `utilities.css` y la usa alguna pantalla: la prueba falla si sobra o si falta).
3. Una lista que carga datos usa `SkeletonList`.
4. Si algo se mueve: duración de un token, solo `transform` y `opacity`, y comprobar que con "reducir movimiento" la pantalla queda
   completa.
5. Correr `npm run test:release` (tokens), `npm run test:ui`, `npm run test:shell` y `npm run test:motion`.

## 9. Qué lo protege

| Prueba | Qué impide que vuelva |
|---|---|
| `tokens-check.mjs` (`test:release`) | Colores, tamaños de letra, huecos, capas y duraciones escritos a mano; un par de colores bajo AA; utilidades sin regla o sobrantes; que los estilos en línea vuelvan a crecer (tope 200; eran 771). |
| `check.mjs` (`test:ui`) | Pantallas en blanco, desborde, fallas de accesibilidad graves (axe), títulos repetidos o ausentes y controles táctiles chicos, en todos los anchos y los dos temas. |
| `shell-flow.mjs` (`test:shell`) | Título del encabezado recortado, ítem activo del menú fuera de vista, listas con círculo en vez de esqueleto, utilidades sin regla y barra de estado que no acompaña al tema; menú de escritorio (tiempos, cancelación, foco, Escape, toque y que no desplace el contenido), barra inferior por perfil y panel lateral de detalle. |
| `motion-flow.mjs` (`test:motion`) | Bucles donde no corresponden, animaciones de más de 420 ms o que muevan algo distinto de `transform` y `opacity`, botones que no responden al toque y "reducir movimiento" que no apaga; realce con mouse, interruptor «Animaciones» (persistencia y aplicación antes de dibujar) e ingreso (válido, inválido, doble envío, pantalla del logo una sola vez). |
| `alerts-flow.mjs` (`test:alerts`) | La pantalla operativa de una alerta y sus recorridos, en celular, horizontal y escritorio, claro y oscuro. |
