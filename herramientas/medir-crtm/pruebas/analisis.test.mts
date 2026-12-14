import { describe, expect, it } from 'vitest';
import { analizar } from '../analisis.mts';
import { leerRespuesta, salidaDelViaje } from '../crtm.mts';
import type { Llegada, Muestra } from '../crtm.mts';

const MIN = 60_000;
const T0 = Date.parse('2026-12-12T10:00:00+01:00');

/** "10:23:15" del 12/12/2026 en el formato del CRTM. */
const iso = (hhmmss: string) => `2026-12-12T${hhmmss}+01:00`;

function llegada(salida: string, hora: string): Llegada {
  return {
    linea: '8__671___',
    nombre: '671',
    sentido: 1,
    destino: 'Majadahonda',
    hora: iso(hora),
    viaje: `8__671____2_${salida}_1_-__23_8__671___`,
    vehiculo: '',
  };
}

const muestra = (minuto: number, llegadas?: Llegada[]): Muestra => ({
  t: T0 + minuto * MIN,
  parada: '8_06516',
  ms: 500,
  ...(llegadas ? { llegadas, sae: { '8__671___': true } } : { error: 'HTTP 502' }),
});

describe('leerRespuesta', () => {
  it('acepta una llegada suelta en vez de una lista', () => {
    const r = leerRespuesta({
      stopTimes: {
        times: { Time: { line: { codLine: '8__671___', shortDescription: '671' }, direction: 1, time: iso('10:00:00'), codIssue: 'x' } },
        linesStatus: { LineStatus: { line: { codLine: '8__671___' }, SAEStatus: true } },
      },
    });
    expect(r.llegadas).toHaveLength(1);
    expect(r.sae).toEqual({ '8__671___': true });
  });

  it('sin llegadas da una lista vacía, y sin stopTimes falla', () => {
    expect(leerRespuesta({ stopTimes: {} }).llegadas).toEqual([]);
    expect(() => leerRespuesta({ error: 1 })).toThrow();
  });
});

describe('salidaDelViaje', () => {
  it('saca la hora de cabecera del codIssue, o null si no la lleva', () => {
    expect(salidaDelViaje('8__671____2_22:45:00_1_-__23_8__671___')).toBe(22 * 3600 + 45 * 60);
    expect(salidaDelViaje('123456')).toBeNull();
  });
});

describe('analizar', () => {
  // Trayecto teórico de 23:15 desde la salida. El viaje de las 10:00 va en vivo: anuncia 10:23:15,
  // se retrasa a 10:25:00 y desaparece en el minuto 25. Los otros dos son horario y no se mueven.
  const muestras: Muestra[] = [];
  for (let m = 0; m <= 30; m++) {
    const enVivo = m < 10 ? '10:23:15' : '10:25:00';
    muestras.push(
      muestra(m, [
        ...(m < 25 ? [llegada('10:00:00', enVivo)] : []),
        llegada('10:15:00', '10:38:15'),
        llegada('10:30:00', '10:53:15'),
      ]),
    );
  }

  it('distingue los viajes que se mueven de los quietos', () => {
    const i = analizar(muestras);
    expect(i.viajes).toBe(3);
    expect(i.cambian).toBe(1);
    expect(i.quietos).toBe(2);
    expect(i.quietosFueraDeHorario).toBe(0);
  });

  it('mide el error contra el momento en que el viaje desaparece', () => {
    const i = analizar(muestras);
    // A 2 min de pasar (minuto 23) anunciaba 10:25:00 y desapareció a las 10:25:00.
    expect(i.errores[2]).toEqual([0]);
    // Se apartó del horario en el minuto 10, 15 antes de pasar.
    expect(i.minutosEnVivo).toEqual([15]);
    expect(i.minutosDesdeQueSeMueve).toEqual([15]);
  });

  it('mide la cobertura con los autobuses que pasaron', () => {
    const i = analizar(muestras);
    // Solo pasa el de las 10:00, que iba en vivo; los otros siguen en la lista al acabar.
    expect(i.pasados).toBe(1);
    expect(i.pasadosEnVivo).toBe(1);
    expect(i.coberturaPorLinea).toEqual(['671: 1 de 1']);
  });

  it('un viaje que falta en una consulta y vuelve no ha pasado todavía', () => {
    const conHueco = [0, 1, 2, 3, 4].map((m) =>
      muestra(m, m === 2 ? [] : [llegada('10:00:00', '10:23:15')]),
    );
    const i = analizar(conHueco);
    expect(i.conHuecos).toBe(1);
    expect(i.pasados).toBe(0);
  });

  it('no toma por paso un viaje que sale de la lista anunciando una hora lejana', () => {
    // Se mueve de 11:00:00 a 11:02:00 y desaparece en el minuto 5, a una hora de su llegada.
    const lejano = [0, 1, 2, 3, 4, 5].map((m) =>
      muestra(m, m < 5 ? [llegada('10:40:00', m < 2 ? '11:00:00' : '11:02:00')] : []),
    );
    const i = analizar(lejano);
    expect(i.cambian).toBe(1);
    expect(i.desaparicionesSinPaso).toBe(1);
    expect(i.errores[2]).toEqual([]);
  });

  it('cuenta una caída cuando fallan todas las consultas diez minutos o más', () => {
    const conCaida = [muestra(0, []), ...Array.from({ length: 12 }, (_, k) => muestra(k + 1)), muestra(13, [])];
    const i = analizar(conCaida);
    expect(i.fallidas).toBe(12);
    expect(i.apagones).toEqual([{ desde: T0 + MIN, hasta: T0 + 12 * MIN }]);
  });
});
