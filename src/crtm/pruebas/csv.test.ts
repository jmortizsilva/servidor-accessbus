import { describe, expect, it } from 'vitest';
import { columnas, partirLineaCsv } from '../csv';

describe('partirLineaCsv', () => {
  it('parte por comas', () => {
    expect(partirLineaCsv('a,b,,d')).toEqual(['a', 'b', '', 'd']);
  });

  it('respeta las comas entre comillas y las comillas dobladas', () => {
    expect(partirLineaCsv('1,"LAS ROZAS, MAJADAHONDA","dice ""hola""",x')).toEqual([
      '1',
      'LAS ROZAS, MAJADAHONDA',
      'dice "hola"',
      'x',
    ]);
  });
});

describe('columnas', () => {
  it('quita la marca BOM de la cabecera', () => {
    const c = columnas('\uFEFFroute_id,route_short_name');
    expect(c.get('route_id')).toBe(0);
    expect(c.get('route_short_name')).toBe(1);
  });
});
