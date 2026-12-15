// Lector de los CSV del GTFS del Consorcio.
//
// Se lee línea a línea porque `stop_times.txt` pesa más de 100 MB. Eso solo es correcto si ningún
// campo lleva un salto de línea dentro, y en los ficheros del Consorcio no pasa (comprobado con el
// GTFS del 2026-12-05). Las comillas sí aparecen, y se respetan.

/** Parte una línea de CSV en campos, con las comillas dobles del estándar (`""` es una comilla). */
export function partirLineaCsv(linea: string): string[] {
  const campos: string[] = [];
  let actual = '';
  let entreComillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (entreComillas) {
      if (c === '"') {
        if (linea[i + 1] === '"') {
          actual += '"';
          i++;
        } else {
          entreComillas = false;
        }
      } else {
        actual += c;
      }
    } else if (c === '"') {
      entreComillas = true;
    } else if (c === ',') {
      campos.push(actual);
      actual = '';
    } else {
      actual += c;
    }
  }
  campos.push(actual);
  return campos;
}

/**
 * Posición de cada columna, a partir de la cabecera. El GTFS no fija el orden de las columnas y
 * algunos ficheros empiezan con la marca BOM, que se quita.
 */
export function columnas(cabecera: string): Map<string, number> {
  const nombres = partirLineaCsv(cabecera.replace(/^\uFEFF/, ''));
  return new Map(nombres.map((n, i) => [n.trim(), i]));
}
