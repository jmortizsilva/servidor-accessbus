import { describe, expect, it } from 'vitest';
import {
  diaSemana,
  fechaMadrid,
  inicioDiaServicio,
  msHastaHora,
  segundosGtfs,
  sumarDias,
} from '../tiempo';

describe('fechas de Madrid', () => {
  it('a las 23:30 UTC ya es el día siguiente en Madrid', () => {
    expect(fechaMadrid(Date.parse('2026-12-15T23:30:00Z'))).toBe('20261216');
    expect(fechaMadrid(Date.parse('2026-12-15T22:30:00Z'))).toBe('20261215');
  });

  it('suma días cruzando meses y años', () => {
    expect(sumarDias('20261231', 1)).toBe('20270101');
    expect(sumarDias('20270301', -1)).toBe('20270228');
  });

  it('el lunes es 0 y el domingo 6', () => {
    expect(diaSemana('20261214')).toBe(0);
    expect(diaSemana('20261215')).toBe(1);
    expect(diaSemana('20261220')).toBe(6);
  });

  it('lee las horas del GTFS que pasan de 24', () => {
    expect(segundosGtfs('07:05:30')).toBe(7 * 3600 + 5 * 60 + 30);
    expect(segundosGtfs('25:30:00')).toBe(25.5 * 3600);
  });
});

describe('inicioDiaServicio', () => {
  it('un día normal de invierno empieza a medianoche de Madrid', () => {
    expect(inicioDiaServicio('20261215')).toBe(Date.parse('2026-12-15T00:00:00+01:00'));
  });

  // El 28 de marzo de 2027 se adelanta la hora. Las 08:00 del horario tienen que ser las 08:00 del
  // reloj, y para eso el día no puede contarse desde la medianoche.
  it('el día del cambio de hora, las 08:00 del horario son las 08:00 del reloj', () => {
    const ocho = inicioDiaServicio('20270328') + 8 * 3600 * 1000;
    expect(ocho).toBe(Date.parse('2027-03-28T08:00:00+02:00'));
  });
});

describe('msHastaHora', () => {
  it('si ya han pasado las 4:00, espera a las de mañana', () => {
    const ahora = Date.parse('2026-12-15T10:00:00+01:00');
    expect(msHastaHora(ahora, 4)).toBe(18 * 3600 * 1000);
  });

  it('si aún no son las 4:00, espera a las de hoy', () => {
    const ahora = Date.parse('2026-12-15T03:00:00+01:00');
    expect(msHastaHora(ahora, 4)).toBe(3600 * 1000);
  });
});
