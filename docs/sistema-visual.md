# Sistema visual de SIGER4

Cómo se ve y cómo se mueve la aplicación, y dónde se cambia cada cosa. Vigente desde la versión 1.23.0. El registro de lo que cambió
y de las pruebas está en la sección 80 de `DEPLOYMENT.md`.

## 1. Dirección

Institucional, técnica y sobria. Lo que se busca es que alguien con las manos ocupadas, de noche o con el sol de frente, encuentre
rápido lo importante:

- **Un solo color de acción**: el azul institucional del logo. Superficies neutras de tono frío (apenas azuladas).
- **El color significa algo**: rojo solo para peligro, acciones destructivas y alertas reales; ámbar para preparación o advertencia;
  verde para confirmación. Ningún color se usa de adorno.
- **Tarjetas separadas por borde, no por sombra.** Las sombras quedan para lo que flota (ventanas, menús, menú lateral).
- **Radios moderados** (4, 6 y 8 px), sin degradados, sin emojis, sin íconos decorativos, sin animaciones permanentes sobre el
  contenido común.
- **El movimiento comunica estado**: algo apareció, algo se está haciendo, algo pide atención. Si no comunica eso, no se mueve.

## 2. Dónde está cada cosa

| Archivo | Qué guarda |
|---|---|
| `frontend/src/styles/tokens.css` | **Única fuente** de colores (claro y oscuro), tipografía, espaciado, formas, sombras, capas y tiempos de movimiento. |
| `frontend/src/styles.css` | Los componentes. Solo usan tokens: ningún color, tamaño de letra, hueco, capa ni duración escritos a mano. |
| `frontend/src/styles/motion.css` | Todo el movimiento y el modo "reducir movimiento". |
| `frontend/src/styles/utilities.css` | Clases `u-*` (margen, alineación, hueco, color de texto) que reemplazan estilos en línea repetidos. |
| `frontend/src/components/ui/` | Piezas compartidas: `SkeletonList`, `FormSheet`, `ActivityBar`, `ConfirmDialog`, `Icon`, `SuccessNotice`, etc. |

Orden de carga (`main.tsx`): `tokens.css`, `styles.css`, `motion.css`, `utilities.css`. Las utilidades van al final y llevan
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
| Estados | `--color-success`, `-warning`, `-danger`, `-info`, cada uno con `-soft` y `-border` |
| Foco | `--color-focus-ring`, `--color-focus-ring-soft` |
| Alertas | `--alert-red`, `--alert-on-red`, `--alert-yellow`, `--alert-on-yellow` y los velos de las tarjetas |

`npm run test:release` (`tokens-check.mjs`) exige, en los dos temas, que cada par texto/fondo que usa la aplicación cumpla **4,5:1**
(WCAG AA) y que el borde de los campos y el anillo de foco cumplan **3:1**.

## 4. Tema claro y tema oscuro

- Es una **elección manual** de la persona (botón del encabezado): nunca se sigue el modo del sistema. Sin elección, claro.
- **Claro**: fondo gris azulado muy suave, tarjetas blancas, encabezado y menú lateral con el azul institucional (`#284f86`).
- **Oscuro**: azul grafito, **no negro**. Tres niveles de superficie (`#0f1620` fondo, `#172130` tarjeta, `#1e2a3c` elevada) que se
  distinguen entre sí; bordes visibles (`#2f3f57`, `#475b7c` y `#6d83a4` para campos); texto `#e8eef7`, `#b6c3d6` y `#90a1b9`; el
  azul de acción se aclara a `#3868b0` para que el blanco encima siga cumpliendo 4,5:1; el encabezado y el menú quedan como el resto
  de las superficies. El rojo y el amarillo de alerta tienen valores propios (`#cf3427`, `#e9ad27`).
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

## 6. Movimiento

Los tiempos salen de `tokens.css` y las reglas de `motion.css`.

| Token | Valor | Para qué |
|---|---|---|
| `--dur-instant` | 100 ms | Respuesta a un toque (presionar, resaltar) |
| `--dur-fast` | 160 ms | Cambios de estado, menús |
| `--dur-normal` | 220 ms | Pantallas, paneles, avisos |
| `--dur-emphasis` | 360 ms | Confirmaciones y cambios importantes |
| `--dur-spin` / `--dur-loop` | 700 ms / 1400 ms | Giro y pulso de los indicadores de carga |

Reglas:

- Solo se animan `transform` y `opacity`; ninguna entrada pasa de 420 ms y ninguna demora una acción ni tapa un botón.
- **Lo único que se mueve en bucle** es lo que pide atención (el halo y el ícono de una alerta activa) o indica trabajo (cargas).
  El contenido común no se mueve solo.
- Los botones, chips y tarjetas elegibles se achican apenas al presionar (`--motion-press`).
- Las entradas de pantalla escalonan el contenido 40 y 80 ms; las ventanas aparecen con una escala leve y las hojas de formulario suben, ambas en `--dur-normal`.
- **Con "reducir movimiento"** (teléfono o navegador): las duraciones y los desplazamientos pasan a casi cero, desaparecen los halos y
  los pulsos, presionar no mueve nada y solo siguen girando, más lento, los indicadores de carga (que dicen que algo está en curso).

## 7. Accesibilidad y adaptación

- Contraste AA en ambos temas (ver 3), foco de teclado visible en todo control y objetivos táctiles de 40 px o más en celular.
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
| `shell-flow.mjs` (`test:shell`) | Título del encabezado recortado, ítem activo del menú fuera de vista, listas con círculo en vez de esqueleto, utilidades sin regla y barra de estado que no acompaña al tema. |
| `motion-flow.mjs` (`test:motion`) | Bucles donde no corresponden, animaciones de más de 420 ms o que muevan algo distinto de `transform` y `opacity`, botones que no responden al toque y "reducir movimiento" que no apaga. |
| `alerts-flow.mjs` (`test:alerts`) | La pantalla operativa de una alerta y sus recorridos, en celular, horizontal y escritorio, claro y oscuro. |
