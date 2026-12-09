import assert from 'node:assert/strict';
import test from 'node:test';
import { WCAG_AA_MINIMUM, contrastRatio } from '../src/domain/accessibility/contrast.ts';
import { colores } from '../src/theme/colores.ts';
import { DURACION, MUELLE, MUELLE_VIVO } from '../src/lib/movimientoConstantes.ts';

// Spec 18: la paleta arcade cumple WCAG 2.1 AA en todas las combinaciones que usa la app.
const FONDOS = ['fondo', 'superficie', 'superficieAlta'];
const TEXTOS = ['texto', 'textoSuave', 'textoBloqueado', 'primario', 'acento', 'exito', 'aviso', 'peligro'];
const RELLENOS_NEON = ['primario', 'acento', 'exito', 'aviso', 'peligro'];

test('[Spec 18] cada texto del tema cumple 4,5:1 sobre cada fondo', () => {
  for (const fondo of FONDOS) {
    for (const texto of TEXTOS) {
      const ratio = contrastRatio(colores[texto], colores[fondo]);
      assert.ok(ratio >= WCAG_AA_MINIMUM.text, `${texto} sobre ${fondo}: ${ratio.toFixed(2)}:1`);
    }
  }
});

test('[Spec 18] el texto sobre un relleno neón cumple 4,5:1', () => {
  for (const relleno of RELLENOS_NEON) {
    const ratio = contrastRatio(colores.sobreNeon, colores[relleno]);
    assert.ok(ratio >= WCAG_AA_MINIMUM.text, `sobreNeon sobre ${relleno}: ${ratio.toFixed(2)}:1`);
  }
});

test('[Spec 18] el borde de los controles cumple 3:1 (1.4.11) sobre fondo y superficie', () => {
  for (const fondo of ['fondo', 'superficie']) {
    const ratio = contrastRatio(colores.bordeControl, colores[fondo]);
    assert.ok(ratio >= WCAG_AA_MINIMUM.nonText, `bordeControl sobre ${fondo}: ${ratio.toFixed(2)}:1`);
  }
});

test('[Spec 18] ninguna duración pasa de 600 ms y los muelles son estables', () => {
  for (const [nombre, ms] of Object.entries(DURACION)) assert.ok(ms <= 600, `${nombre}: ${ms} ms`);
  for (const muelle of [MUELLE, MUELLE_VIVO]) {
    assert.ok(muelle.damping > 0 && muelle.stiffness > 0 && muelle.mass > 0);
  }
});
