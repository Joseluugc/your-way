---
name: uml-visual-paradigm
description: Pasa un diagrama de docs/diagramas (PNG y su .md con Mermaid) a UML correcto dibujado en Visual Paradigm Online con el MCP de Chrome, lo exporta a PNG, sustituye la imagen y reescribe el .md. Úsala cuando pidan «pasar a UML», «corregir el diagrama X», «redibujar en Visual Paradigm» o modificar un diagrama Mermaid y generar su versión UML.
---

# Diagramas UML con Visual Paradigm Online

Convierte los diagramas de `docs/diagramas/` (hechos antes en Mermaid) en UML correcto dibujado en **Visual Paradigm Online** (VP) mediante Claude in Chrome, y deja el `.md` al día. Todo en español.

Código JS de apoyo: [`vp-helpers.js`](vp-helpers.js). Léelo antes de dibujar.

## Flujo

### 1. Entender el diagrama

1. Lee el PNG (`docs/diagramas/<nombre>.png`) y su `.md` (Mermaid, tablas de actores y casos).
2. Si el usuario pide cambios («modificar el Mermaid»), aplícalos al modelo antes de dibujar: renombrar burbujas, añadir/quitar casos, actores o relaciones.
3. **Comprueba contra el código** cada afirmación dudosa (pantalla, RPC, permisos, qué lee o graba el NFC) con `grep` en `app-eventos/src` y `supabase/migrations`. No inventes.
4. Corrige lo que no sea UML, y **dilo al usuario antes o al entregar**:
   - Nada de subsistemas o cajas anidadas dentro del sistema: un único límite del sistema.
   - Si varios actores comparten casos, crea un **actor abstracto** (`<i>Nombre</i><br>{abstract}`) y generalizaciones hacia él (p. ej. *Miembro del evento*, *Gestor del evento* = `puede_gestionar_evento`).
   - `«include»`: del caso base al incluido. `«extend»`: de la extensión al caso base, con la condición entre corchetes `[...]`.
   - Las extensiones e inclusiones no llevan asociación con actores.
   - Un actor sin cuenta no tiene rol (`USER` solo existe tras registrarse).
5. Si hay una decisión de modelado discutible (p. ej. una burbuja «Crear y editar X»), pregunta o respeta lo que el usuario ya decidió, y documéntalo en el `.md`.

### 2. Dibujar en VP

1. Carga las herramientas de Chrome en una sola `ToolSearch` (incluye `javascript_tool`), llama a `tabs_context_mcp` y abre una pestaña nueva con la URL del tipo de diagrama:
   `https://online.visual-paradigm.com/app/diagrams/#diagram:proj=0&type=UseCaseDiagram&width=11&height=8.5&unit=inch`
   (otros tipos: `ClassDiagram`, `SequenceDiagram`, `StateMachineDiagram`, `ActivityDiagram`, `ERDiagram`; o «Create New» en el dashboard).
2. Engancha el grafo mxGraph con `hookGraph()` de `vp-helpers.js` y haz un clic en el lienzo vacío: queda en `window.__g`.
3. **Estilos**: VP usa shapes propios (`shape=UseCase`, `shape=Actor`, `shape=System`…). Para un tipo nuevo, haz clic en un elemento de la paleta (inserta el vértice) y lee su `style` con `dumpCells()`. Las relaciones de la paleta no se insertan con clic ni arrastre automatizado: créalas con los estilos UML estándar de `vp-helpers.js` (asociación, include/extend, generalización).
4. Genera todo el diagrama en **una transacción** (`model.beginUpdate/endUpdate`) con `insertVertex`/`insertEdge`. Pautas de maquetación que funcionan:
   - Sistema: `shape=System` con `fillColor=#FFFFFF` y título en negrita.
   - Casos en columnas: columna A (asociados a actores, x≈400, alto 56, paso 74), columna B a la derecha (x≈740) para incluidos y extensiones.
   - Asociaciones con `entryX=0;entryY=0.5` (entran por la izquierda de la elipse) y `exitX=1;exitY=0.3` (no tachan la etiqueta del actor).
   - Casos de uso con `perimeter=ellipsePerimeter`.
   - Generalizaciones ortogonales que entren por la izquierda del actor abstracto (`entryY` 0.3 y 0.7 para no solapar).
   - Etiquetas de `«extend»` desplazadas hacia el origen (`geometry.x = -0.3`) si se amontonan.
5. Haz captura (`screenshot`/`zoom`) y corrige solapes y cruces de líneas antes de exportar.
6. Renombra el diagrama (clic en «Untitled» → nombre → «Rename»).

### 3. Exportar

1. **VP sin sesión no guarda** (Ctrl+S pide «Log in»). Si hace falta guardar, pide al usuario que inicie sesión él; nunca escribas credenciales.
2. Export → «Save as PNG» → Scale `200%`, Border Width `80` → Export → «Download» (dispositivo). El borde evita que la marca de agua «Made with Visual Paradigm» del plan gratuito tape el diagrama.
3. Descargar requiere que el usuario lo haya pedido o lo apruebe.
4. Busca el fichero en `~/Descargas` (`ls -lt`), **ábrelo con Read y compruébalo** (marca de agua, textos cortados, cruces).
5. Las coordenadas de clic de los menús dependen del tamaño de ventana: si fallan, usa `find` o `read_page` en vez de reutilizar coordenadas.

### 4. Actualizar el repositorio

1. Con permiso del usuario, copia el PNG sobre `docs/diagramas/<nombre>.png`.
2. Reescribe `docs/diagramas/<nombre>.md` siguiendo el formato de `casos-uso-asistente.md` y `casos-uso-gestion.md`:
   - Título, a qué tarea y anexo pertenece, y que está hecho en VP (escala 200 %, borde 80) y **no guardado** en un workspace.
   - La imagen (`![...](<nombre>.png)`) y el **pie de figura**; se quita el bloque Mermaid.
   - «Cómo leerlo» con la notación UML usada.
   - Decisiones de modelado conscientes (p. ej. «Casos de uso agrupados»: burbujas que juntan X e Y por orden, aunque no sea lo correcto en UML).
   - Tablas de actores y de casos (o elementos) con dónde están en la app y notas verificadas en el código.
3. No hagas commit salvo que lo pidan (convención: `actualizar diagrama X [TASK-NN]`).
4. Al terminar, di qué exports intermedios han quedado en `~/Descargas`.

## Reglas

- Las acciones en el navegador siguen las normas de seguridad: nada de credenciales, no aceptar diálogos ni banners sin preguntar, tabs propias.
- Si el editor de VP cambia y `hookGraph()` no encuentra el grafo tras 2–3 intentos, para y pregunta.
- No reutilices IDs de pestañas de otra sesión.
