/**
 * Empaqueta los minijuegos de `minijuegos/` en HTML autónomos y genera
 * `src/minijuegos/generado/juegosHtml.ts` (Spec 13b, TASK-47).
 *
 * Uso: `npm run minijuegos:build` (antes comprueba los tipos con `tsc -p minijuegos`).
 * `generarModulo()` se exporta para que `tests/minijuegosGenerado.test.mjs` compruebe que el
 * fichero commiteado está al día con la fuente.
 */
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Jest transforma este módulo a CommonJS con Babel y deja `import.meta.url` en null: ahí se usa
// `__dirname`. Con Node (ESM) `__dirname` no existe y se usa `import.meta.url`.
const DIRECTORIO_SCRIPT =
  typeof __dirname === 'string' ? __dirname : dirname(fileURLToPath(import.meta.url));
const RAIZ = join(DIRECTORIO_SCRIPT, '..');

/** Juegos incluidos. Cada uno tiene su entrada en `minijuegos/entradas/<id>.ts`. */
export const JUEGOS = ['serpentina', 'caida', 'bloque-buster', 'gloton', 'invasores', 'rocas'];

export const RUTA_MODULO = join(RAIZ, 'src', 'minijuegos', 'generado', 'juegosHtml.ts');

async function empaquetar(id) {
  const resultado = await build({
    absWorkingDir: RAIZ,
    entryPoints: [`minijuegos/entradas/${id}.ts`],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2019',
    minify: true,
    legalComments: 'none',
    charset: 'utf8',
    logLevel: 'silent',
  });
  return resultado.outputFiles[0].text.trim();
}

function plantillaHtml(id, codigo) {
  // Un `</script` dentro del código cerraría la etiqueta antes de tiempo.
  const seguro = codigo.replace(/<\/script/gi, '<\\/script');
  return [
    '<!DOCTYPE html>',
    '<html lang="es">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">',
    `<title>${id}</title>`,
    '</head>',
    '<body>',
    `<script>${seguro}</script>`,
    '</body>',
    '</html>',
  ].join('');
}

/** Devuelve el contenido de `juegosHtml.ts`, con saltos de línea `\n`. */
export async function generarModulo() {
  const lineas = [
    '// GENERADO por scripts/build-minijuegos.mjs. No se edita a mano: ejecuta `npm run minijuegos:build`.',
    "import type { IdMinijuego } from '../../domain/minijuegos/catalogo';",
    '',
    'export const JUEGOS_HTML: Record<IdMinijuego, string> = {',
  ];
  for (const id of JUEGOS) {
    const html = plantillaHtml(id, await empaquetar(id));
    lineas.push(`  ${/^[a-z]+$/.test(id) ? id : `'${id}'`}: ${JSON.stringify(html)},`);
  }
  lineas.push('};', '');
  return lineas.join('\n');
}

async function main() {
  const modulo = await generarModulo();
  await mkdir(dirname(RUTA_MODULO), { recursive: true });
  await writeFile(RUTA_MODULO, modulo, 'utf8');
  console.log(`Minijuegos generados (${JUEGOS.join(', ')}) en ${RUTA_MODULO}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
