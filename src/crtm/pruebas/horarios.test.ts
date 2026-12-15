import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { leerGtfs } from '../gtfs';
import { Horarios, proximasSalidas, rotuloViaje } from '../horarios';
import { GTFS_PRUEBA, horaMadrid } from './gtfsPrueba';
import { zipMinimo } from './zipMinimo';

let carpeta: string;
let horarios: Horarios;

beforeAll(async () => {
  carpeta = await mkdtemp(join(tmpdir(), 'crtm-prueba-'));
  const ruta = join(carpeta, 'gtfs.zip');
  await writeFile(ruta, zipMinimo(GTFS_PRUEBA));
  ({ horarios } = await leerGtfs(ruta));
});

afterAll(async () => {
  await rm(carpeta, { recursive: true, force: true });
});

function salidas(codigo: string, fecha: string, hora: string) {
  return proximasSalidas(horarios, codigo, horaMadrid(fecha, hora))?.map((s) => ({
    linea: s.linea,
    hora: new Date(s.hora).toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid' }),
    rotulo: s.rotulo,
  }));
}

describe('leerGtfs', () => {
  it('lee la versión y junta los viajes iguales en un recorrido', () => {
    expect(horarios.version).toBe('20261205');
    // v1, v1bis y v2 tienen las mismas paradas y desfases; v3 es otra línea.
    expect(horarios.recorridos).toHaveLength(2);
  });
});

describe('proximasSalidas', () => {
  it('da las salidas de la ventana, ordenadas y sin repetir el viaje duplicado', () => {
    expect(salidas('00002', '2026-12-15', '07:55:00')).toEqual([
      { linea: '626', hora: '8:10:00', rotulo: 'VILLANUEVA DE LA CAÑADA' },
      { linea: '626', hora: '9:10:00', rotulo: 'VILLANUEVA DE LA CAÑADA' },
    ]);
  });

  it('no da las que ya han pasado ni las que quedan fuera de las dos horas', () => {
    expect(salidas('00002', '2026-12-15', '08:15:00')).toEqual([
      { linea: '626', hora: '9:10:00', rotulo: 'VILLANUEVA DE LA CAÑADA' },
    ]);
    expect(salidas('00002', '2026-12-15', '05:00:00')).toEqual([]);
  });

  it('un viaje de anoche que pasa de medianoche sale a la 01:05 del día siguiente', () => {
    expect(salidas('00002', '2026-12-16', '01:00:00')).toEqual([
      { linea: 'N303', hora: '1:05:00', rotulo: 'ARGANDA' },
    ]);
  });

  it('el día que el calendario quita (8 de diciembre) no hay salidas de laborables', () => {
    expect(salidas('00002', '2026-12-08', '07:55:00')).toEqual([]);
  });

  it('en la parada final no sale nada, pero la parada existe', () => {
    expect(salidas('00003', '2026-12-15', '08:00:00')).toEqual([]);
  });

  it('una parada que no está en el GTFS da undefined', () => {
    expect(salidas('99999', '2026-12-15', '08:00:00')).toBeUndefined();
  });

  it('respeta el máximo', () => {
    const r = proximasSalidas(horarios, '00002', horaMadrid('2026-12-15', '07:55:00'), {
      ventanaMs: 2 * 3600 * 1000,
      maximo: 1,
    });
    expect(r).toHaveLength(1);
  });
});

describe('rotuloViaje', () => {
  it('quita el código de tipo de día y la línea', () => {
    expect(rotuloViaje('lv 658A MADRID (Moncloa)', '658A')).toBe('MADRID (Moncloa)');
    expect(rotuloViaje('vsvf 691 MADRID (Moncloa)', '691')).toBe('MADRID (Moncloa)');
    expect(rotuloViaje('626 VILLANUEVA DE LA CAÑADA', '626')).toBe('VILLANUEVA DE LA CAÑADA');
  });

  it('deja como está lo que no empieza por la línea', () => {
    expect(rotuloViaje('MADRID (Pavones)-MORATA DE TAJUÑA', '336')).toBe(
      'MADRID (Pavones)-MORATA DE TAJUÑA',
    );
    expect(rotuloViaje('sdf SE COTOS', '692')).toBe('SE COTOS');
  });
});
