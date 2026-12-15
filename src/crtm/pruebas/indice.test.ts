import { describe, expect, it } from 'vitest';
import { construirIndice, DatosIndice, nombreMunicipio } from '../indice';

describe('nombreMunicipio', () => {
  it('pone delante el artículo que el INE escribe al final', () => {
    expect(nombreMunicipio('Rozas de Madrid, Las')).toBe('Las Rozas de Madrid');
    expect(nombreMunicipio('Escorial, El')).toBe('El Escorial');
    expect(nombreMunicipio('Majadahonda')).toBe('Majadahonda');
  });
});

// Línea 626 con dos recorridos en el sentido 0: el normal (A-B-C, dos viajes) y una variante
// por D (A-D-C, un viaje). Y un sentido 1 de vuelta (C-A).
function datosPrueba(
  municipios: Record<string, string> = { 10001: 'Majadahonda', 10003: 'Las Rozas de Madrid' },
): DatosIndice {
  const parada = (n: number, lat: number) => ({
    id: `par_8_1000${n}`,
    codigo: `1000${n}`,
    nombre: `P${n}`,
    lat,
    lon: -3.8,
  });
  return {
    lineas: [{ id: '8__626___', nombre: '626', nombreLargo: 'LAS ROZAS-MAJADAHONDA' }],
    paradas: [
      parada(3, 40.5),
      parada(1, 40.4),
      parada(2, 40.45),
      parada(4, 40.4001),
      parada(9, 41),
    ],
    viajes: [
      { id: 'v1', ruta: '8__626___', sentido: '0', nombre: 'lv 626 LAS ROZAS' },
      { id: 'v2', ruta: '8__626___', sentido: '0', nombre: '626 LAS ROZAS' },
      { id: 'v3', ruta: '8__626___', sentido: '0', nombre: '626 LAS ROZAS por D' },
      { id: 'v4', ruta: '8__626___', sentido: '1', nombre: '626 MAJADAHONDA' },
    ],
    pasos: new Map<string, [number, string][]>([
      // Desordenados a propósito: el GTFS no obliga a ordenarlos.
      [
        'v1',
        [
          [2, 'par_8_10002'],
          [1, 'par_8_10001'],
          [3, 'par_8_10003'],
        ],
      ],
      [
        'v2',
        [
          [1, 'par_8_10001'],
          [2, 'par_8_10002'],
          [3, 'par_8_10003'],
        ],
      ],
      [
        'v3',
        [
          [1, 'par_8_10001'],
          [2, 'par_8_10004'],
          [3, 'par_8_10003'],
        ],
      ],
      [
        'v4',
        [
          [1, 'par_8_10003'],
          [2, 'par_8_10001'],
        ],
      ],
    ]),
    municipioDeParada: (codigo: string) => municipios[codigo],
    version: '20261205',
    generado: '2026-12-15',
  };
}

describe('construirIndice', () => {
  const indice = construirIndice(datosPrueba());
  const codigo = (i: number) => indice.paradas[i][0];

  it('solo mete las paradas con viajes, ordenadas por código', () => {
    expect(indice.paradas.map((p) => p[0])).toEqual(['10001', '10002', '10003', '10004']);
  });

  it('enseña el recorrido que más viajes hace, con el rótulo más repetido', () => {
    const [nombre, , sentidos] = indice.lineas[0];
    expect(nombre).toBe('626');
    expect(sentidos[0][0]).toBe('LAS ROZAS');
    expect(sentidos[0][1].map(codigo)).toEqual(['10001', '10002', '10003']);
    expect(sentidos[1][1].map(codigo)).toEqual(['10003', '10001']);
  });

  it('la parada de la variante también dice que sale la línea', () => {
    const i = indice.paradas.findIndex((p) => p[0] === '10004');
    expect(indice.pasan[i]).toEqual([0, 0]);
  });

  it('en la parada final no sale el sentido que termina ahí', () => {
    const i = indice.paradas.findIndex((p) => p[0] === '10003');
    // Sale el sentido 1 (que empieza ahí), no el 0 (que termina ahí).
    expect(indice.pasan[i]).toEqual([0, 1]);
  });

  it('una parada sin municipio toma el de otra a menos de 300 metros', () => {
    // 10004 está a unos 11 metros de 10001 (Majadahonda); 10002 está a 5 km de todo.
    const municipio = (c: string) => {
      const p = indice.paradas.find((x) => x[0] === c)!;
      return p[4] < 0 ? undefined : indice.municipios[p[4]];
    };
    expect(municipio('10004')).toBe('Majadahonda');
    expect(municipio('10002')).toBeUndefined();
    expect(municipio('10003')).toBe('Las Rozas de Madrid');
  });

  it('redondea las coordenadas a cinco decimales', () => {
    const d = datosPrueba();
    d.paradas[1].lat = 40.123456789;
    const i = construirIndice(d);
    expect(i.paradas[0][2]).toBe(40.12346);
  });
});
