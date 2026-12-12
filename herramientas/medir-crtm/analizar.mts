// Lee lo que ha grabado grabar.mts y escribe el informe.
// Uso: node analizar.mts <carpeta>

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { analizar, formatearInforme } from './analisis.mts';
import type { Muestra } from './crtm.mts';

const carpeta = process.argv[2] ?? 'datos/crtm';
const ficheros = (await readdir(carpeta)).filter((f) => f.endsWith('.jsonl')).sort();
const muestras: Muestra[] = [];
for (const f of ficheros) {
  for (const linea of (await readFile(join(carpeta, f), 'utf8')).split('\n')) {
    // La última línea puede estar a medias si se copió mientras grababa.
    try {
      if (linea) muestras.push(JSON.parse(linea) as Muestra);
    } catch {
      /* línea cortada */
    }
  }
}
console.log(`${ficheros.length} días (${ficheros[0] ?? '—'} a ${ficheros.at(-1) ?? '—'})\n`);
console.log(formatearInforme(analizar(muestras)));
