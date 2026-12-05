import assert from 'node:assert/strict';
import test from 'node:test';
import {
    CODIGO_NIVEL_CRITICO,
    nivelesNuevos,
    progresoCritico,
    UMBRALES_CRITICO,
} from '../src/domain/gamification/criticoStands.ts';

test('[US-14b.3] umbrales de bronce, plata y oro y sus códigos', () => {
    assert.deepEqual({ ...UMBRALES_CRITICO }, { BRONCE: 25, PLATA: 50, ORO: 100 });
    assert.deepEqual({ ...CODIGO_NIVEL_CRITICO }, {
        BRONCE: 'CRITICO_BRONCE',
        PLATA: 'CRITICO_PLATA',
        ORO: 'CRITICO_ORO',
    });
});

test('[US-14b.3] con 8 stands: la 2.ª valoración da bronce, la 4.ª plata y la 8.ª oro', () => {
    const conseguidos = [];
    const ganadosEn = {};
    for (let valorados = 1; valorados <= 8; valorados += 1) {
        for (const nivel of nivelesNuevos(valorados, 8, conseguidos)) {
            conseguidos.push(nivel);
            ganadosEn[nivel] = valorados;
        }
    }
    assert.deepEqual(ganadosEn, { BRONCE: 2, PLATA: 4, ORO: 8 });
});

test('[US-14b.3] con 1 stand, su valoración da los tres niveles a la vez', () => {
    assert.deepEqual(nivelesNuevos(1, 1, []), ['BRONCE', 'PLATA', 'ORO']);
});

test('[US-14b.3] sin stands no hay insignia ni siguiente nivel', () => {
    assert.deepEqual(nivelesNuevos(0, 0, []), []);
    assert.deepEqual(progresoCritico(0, 0, []), { valorados: 0, total: 0, nivelActual: null, siguiente: null });
});

test('[US-14b.3] no repite niveles ya conseguidos', () => {
    assert.deepEqual(nivelesNuevos(4, 8, ['BRONCE']), ['PLATA']);
    assert.deepEqual(nivelesNuevos(4, 8, ['BRONCE', 'PLATA']), []);
});

test('[US-14b.3] progreso: «3 de 8 valorados · Plata al valorar 1 más»', () => {
    assert.deepEqual(progresoCritico(3, 8, ['BRONCE']), {
        valorados: 3,
        total: 8,
        nivelActual: 'BRONCE',
        siguiente: { nivel: 'PLATA', faltan: 1 },
    });
    assert.deepEqual(progresoCritico(0, 8, []).siguiente, { nivel: 'BRONCE', faltan: 2 });
});

test('[US-14b.3] si se añade un stand tras el oro, el oro se mantiene y el progreso es 8 de 9', () => {
    const progreso = progresoCritico(8, 9, ['BRONCE', 'PLATA', 'ORO']);
    assert.equal(progreso.nivelActual, 'ORO');
    assert.equal(progreso.siguiente, null);
    assert.deepEqual([progreso.valorados, progreso.total], [8, 9]);
    assert.deepEqual(nivelesNuevos(8, 9, ['BRONCE', 'PLATA', 'ORO']), []);
});

test('[US-14b.3] rechaza contadores negativos o no enteros', () => {
    assert.throws(() => nivelesNuevos(-1, 8, []), RangeError);
    assert.throws(() => progresoCritico(1.5, 8, []), RangeError);
});