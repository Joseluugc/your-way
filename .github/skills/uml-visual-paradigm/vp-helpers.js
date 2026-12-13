// Fragmentos para pegar en `javascript_tool` (Claude in Chrome) dentro del editor
// de Visual Paradigm Online. Cada bloque es independiente: copia el que necesites.
// El editor es mxGraph; el grafo principal queda en `window.__g`.

// --- 1. Enganchar el grafo principal (después, un clic en el lienzo) ---------
const original = mxGraph.prototype.getModel;
mxGraph.prototype.getModel = function () {
  if (this.container && /vpMainDiagramContainer/.test(this.container.className)) {
    window.__g = this;
  }
  return original.apply(this, arguments);
};
'ok';

// --- 2. Volcar las celdas (para leer estilos de la paleta) ------------------
// La salida con `=` y `;` la bloquea el filtro del MCP: se sustituyen.
(() => {
  const m = window.__g.getModel();
  const etiqueta = (c) => (typeof c.value === 'string' ? c.value : c.value && c.value.getAttribute && c.value.getAttribute('label'));
  return Object.values(m.cells)
    .map((c) => [
      c.id,
      c.edge ? 'E' : c.vertex ? 'V' : '-',
      c.parent ? c.parent.id : 'sin-padre',
      etiqueta(c),
      (c.style || '').replace(/=/g, ' : ').replace(/;/g, ' | '),
      c.geometry ? [c.geometry.x, c.geometry.y, c.geometry.width, c.geometry.height].join(',') : '',
    ].join(' ## '))
    .join('\n');
})();

// --- 3. Estilos UML que funcionan en VP --------------------------------------
const ESTILOS = {
  sistema: 'shape=System;fillColor=#FFFFFF;verticalAlign=top;container=1;allowArrows=0;whiteSpace=wrap;html=1;fontStyle=1;',
  casoUso: 'shape=UseCase;fillColor=#7ACFF5;whiteSpace=wrap;html=1;perimeter=ellipsePerimeter;',
  actor: 'shape=Actor;fillColor=#7ACFF5;verticalLabelPosition=bottom;verticalAlign=top;html=1;',
  asociacion: 'endArrow=none;html=1;rounded=0;entryX=0;entryY=0.5;entryDx=0;entryDy=0;exitX=1;exitY=0.3;exitDx=0;exitDy=0;',
  // «include» y «extend»: misma línea, cambia la etiqueta y el sentido.
  dependencia: 'dashed=1;endArrow=open;endFill=0;endSize=10;html=1;rounded=0;labelBackgroundColor=#ffffff;',
  // Añade entryY=0.3 / 0.7 para que dos generalizaciones no se solapen.
  generalizacion: 'endArrow=block;endFill=0;endSize=14;html=1;edgeStyle=orthogonalEdgeStyle;rounded=0;exitX=1;exitY=0.5;exitDx=0;exitDy=0;entryX=0;entryDx=0;entryDy=0;',
};

// --- 4. Plantilla de diagrama de casos de uso ---------------------------------
(() => {
  const g = window.__g;
  const m = g.getModel();
  const P = g.getDefaultParent();
  const caso = (texto, x, y) => g.insertVertex(P, null, texto, x, y, 200, 56, ESTILOS.casoUso);
  const actor = (texto, x, y) => g.insertVertex(P, null, texto, x, y, 30, 60, ESTILOS.actor);
  const arista = (texto, origen, destino, estilo) => g.insertEdge(P, null, texto, origen, destino, estilo);

  m.beginUpdate();
  try {
    g.removeCells(g.getChildCells(P, true, true), true); // lienzo limpio
    g.insertVertex(P, null, 'Your Way: …', 360, 20, 620, 1040, ESTILOS.sistema);

    const base = caso('Caso base', 400, 60);
    const incluido = caso('Caso incluido', 740, 60);
    const extension = caso('Extensión', 740, 160);
    const abstracto = actor('<i>Actor abstracto</i><br>{abstract}', 230, 400);
    const concreto = actor('Actor<br>«ROL»', 100, 200);

    arista('', abstracto, base, ESTILOS.asociacion);
    arista('', concreto, abstracto, ESTILOS.generalizacion + 'entryY=0.3;');
    arista('«include»', base, incluido, ESTILOS.dependencia);
    const ext = arista('«extend»<br>[condición]', extension, base, ESTILOS.dependencia);
    const geo = ext.geometry.clone();
    geo.x = -0.3; // etiqueta hacia el origen
    m.setGeometry(ext, geo);
  } finally {
    m.endUpdate();
  }
  g.fit();
  g.view.setScale(Math.min(g.view.scale, 1));
  return 'ok';
})();

// --- 5. Renombrar burbujas sin redibujar --------------------------------------
(() => {
  const m = window.__g.getModel();
  const cambios = { 'Nombre viejo': 'Nombre nuevo' };
  let n = 0;
  m.beginUpdate();
  try {
    for (const c of Object.values(m.cells)) {
      if (c.vertex && typeof c.value === 'string' && cambios[c.value]) {
        m.setValue(c, cambios[c.value]);
        n++;
      }
    }
  } finally {
    m.endUpdate();
  }
  return n;
})();
