import assert from 'node:assert/strict';
import test from 'node:test';
import { BAYESIAN_M, bayesianScore, mediaGlobal, rankStands } from '../src/domain/gamification/ranking.ts';

const stand = (standId, standName, ratingCount, averageStars, extra = {}) => ({
    standId,
    standName,
    ratingCount,
    averageStars,
    stampCount: 0,
    ...extra,
});

test('[US-14b.4] media bayesiana con m = 5 y sin valoraciones vale C', () => {
    assert.equal(BAYESIAN_M, 5);
    assert.equal(bayesianScore(5, 5, 3), 4); // (25 + 15) / 10
    assert.equal(bayesianScore(0, null, 3.4), 3.4);
    assert.equal(bayesianScore(0, null, 0), 0);
});

test('[US-14b.4] C es la media de todas las valoraciones del evento', () => {
    assert.equal(mediaGlobal([stand('a', 'A', 2, 5), stand('b', 'B', 2, 3), stand('c', 'C', 0, null)]), 4);
    assert.equal(mediaGlobal([stand('a', 'A', 0, null)]), 0);
});

test('[US-14b.4] un stand con muchas valoraciones adelanta a uno con una sola de 5', () => {
    const ranking = rankStands([stand('uno', 'Uno', 1, 5), stand('muchos', 'Muchos', 20, 4.6), stand('flojo', 'Flojo', 10, 2)]);
    assert.deepEqual(ranking.map((entry) => entry.standId), ['muchos', 'uno', 'flojo']);
});

test('[US-14b.4] desempata por número de valoraciones y después por nombre sin mayúsculas', () => {
    const ranking = rankStands([
        stand('b', 'beta', 0, null),
        stand('a', 'Alfa', 0, null),
        stand('x', 'Xilo', 4, 4),
        stand('y', 'Yate', 2, 4),
    ]);
    assert.deepEqual(ranking.map((entry) => entry.standName), ['Xilo', 'Yate', 'Alfa', 'beta']);
});

test('[US-14b.4] posiciones consecutivas, 2 decimales y «sin media» para v = 0', () => {
    const ranking = rankStands([stand('a', 'A', 3, 4.666666), stand('b', 'B', 0, null), stand('c', 'C', 0, null)]);
    assert.deepEqual(ranking.map((entry) => entry.position), [1, 2, 3]);
    assert.equal(ranking[0].averageStars, 4.67);
    assert.equal(ranking[0].bayesianScore, 4.67);
    assert.equal(ranking[1].averageStars, null);
    assert.equal(ranking[1].ratingCount, 0);
});

test('[US-14b.4] los stands borrados no aparecen ni cuentan para C', () => {
    const ranking = rankStands([
        stand('a', 'A', 2, 4),
        stand('borrado', 'Borrado', 50, 1, { deletedAt: '2026-12-01T10:00:00.000Z' }),
    ]);
    assert.deepEqual(ranking.map((entry) => entry.standId), ['a']);
    assert.equal(ranking[0].bayesianScore, 4);
});

test('[US-14b.4] sin stands devuelve una lista vacía', () => {
    assert.deepEqual(rankStands([]), []);
});