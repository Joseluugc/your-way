import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enTransaccion } from '../src/database/transaccion.ts';

/** Imita `withTransactionAsync` de expo-sqlite: no es exclusiva y SQLite no admite BEGIN anidados. */
function crearDbFalsa() {
  let enCurso = false;
  return {
    async withTransactionAsync(task) {
      if (enCurso) throw new Error('cannot start a transaction within a transaction');
      enCurso = true;
      try {
        await task();
      } finally {
        enCurso = false;
      }
    },
  };
}

const pausa = () => new Promise((resolve) => setTimeout(resolve, 5));

test('enTransaccion serializa transacciones concurrentes en la misma conexión', async () => {
  const db = crearDbFalsa();
  const orden = [];
  await Promise.all(
    ['a', 'b', 'c'].map((nombre) =>
      enTransaccion(db, async () => {
        orden.push(`${nombre}:inicio`);
        await pausa();
        orden.push(`${nombre}:fin`);
      }),
    ),
  );
  assert.deepEqual(orden, ['a:inicio', 'a:fin', 'b:inicio', 'b:fin', 'c:inicio', 'c:fin']);
});

test('una transacción fallida no bloquea las siguientes', async () => {
  const db = crearDbFalsa();
  const fallida = enTransaccion(db, async () => {
    throw new Error('fallo');
  });
  let ejecutada = false;
  const siguiente = enTransaccion(db, async () => {
    ejecutada = true;
  });
  await assert.rejects(fallida, /fallo/);
  await siguiente;
  assert.equal(ejecutada, true);
});
