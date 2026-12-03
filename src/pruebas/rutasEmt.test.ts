import { describe, expect, it } from 'vitest';
import { claveConsulta, consultaPermitida } from '../rutasEmt';

// Las ocho llamadas que hace AccessBus (src/services/emt.ts de la app), con valores reales.
const PERMITIDAS: [string, string, string][] = [
  ['GET', '/v2/transport/busemtmad/stops/arroundxy/-3.7038/40.4168/300/', 'cercanas'],
  ['GET', '/v1/transport/busemtmad/stops/72/detail/', 'parada'],
  ['POST', '/v2/transport/busemtmad/stops/72/arrives/', 'llegadas'],
  ['GET', '/v2/transport/busemtmad/lines/info/20261127/', 'lineas'],
  ['GET', '/v1/transport/busemtmad/lines/027/stops/1/', 'paradasLinea'],
  ['GET', '/v1/transport/busemtmad/lines/001/info/20261127/', 'horarios'],
  ['GET', '/v1/transport/busemtmad/lines/incidents/N1/', 'incidencias'],
  ['GET', '/v1/transport/busemtmad/calendar/20261127/20261127/', 'calendario'],
];

describe('consultas permitidas', () => {
  it.each(PERMITIDAS)('%s %s es «%s»', (metodo, ruta, tipo) => {
    expect(consultaPermitida(metodo, ruta)?.tipo).toBe(tipo);
  });

  it('acepta las coordenadas con todos los decimales que da el GPS', () => {
    // Así las escribe JavaScript a partir de lo que da el GPS.
    const lat = String(40.41677512345679);
    const lon = String(-3.7037901234567);
    expect(lat.split('.')[1].length).toBeGreaterThan(10);
    expect(
      consultaPermitida('GET', `/v2/transport/busemtmad/stops/arroundxy/${lon}/${lat}/3000/`)?.tipo,
    ).toBe('cercanas');
  });

  it('no deja pasar nada de la cuenta ni de otras partes de la API', () => {
    expect(consultaPermitida('GET', '/v2/mobilitylabs/user/login/')).toBeUndefined();
    expect(consultaPermitida('GET', '/v1/mobilitylabs/user/whoami/')).toBeUndefined();
    expect(consultaPermitida('GET', '/v2/transport/bicimad/stations/')).toBeUndefined();
  });

  it('exige el método de cada consulta', () => {
    expect(consultaPermitida('GET', '/v2/transport/busemtmad/stops/72/arrives/')).toBeUndefined();
    expect(consultaPermitida('POST', '/v1/transport/busemtmad/stops/72/detail/')).toBeUndefined();
    expect(consultaPermitida('DELETE', '/v1/transport/busemtmad/stops/72/detail/')).toBeUndefined();
  });

  it('no se deja colar otra ruta con barras codificadas ni con ..', () => {
    expect(
      consultaPermitida('GET', '/v1/transport/busemtmad/stops/72%2F..%2F..%2Fuser/detail/'),
    ).toBeUndefined();
    expect(consultaPermitida('GET', '/v1/transport/busemtmad/stops/../detail/')).toBeUndefined();
    expect(consultaPermitida('GET', '/v1/transport/busemtmad/stops/%E0%A4%A/detail/')).toBeUndefined();
  });

  it('mantiene los ceros a la izquierda: «001» y «1» son líneas distintas', () => {
    expect(consultaPermitida('GET', '/v1/transport/busemtmad/lines/001/stops/1/')?.ruta).toBe(
      '/v1/transport/busemtmad/lines/001/stops/1/',
    );
  });

  it('solo hay sentidos 1 y 2', () => {
    expect(consultaPermitida('GET', '/v1/transport/busemtmad/lines/27/stops/3/')).toBeUndefined();
  });
});

describe('el cuerpo de las llegadas', () => {
  const ruta = '/v2/transport/busemtmad/stops/72/arrives/';

  it('lo arma el servidor y del móvil solo toma los dos interruptores', () => {
    const consulta = consultaPermitida('POST', ruta, {
      cultureInfo: 'EN',
      Text_StopRequired_YN: 'Y',
      Text_EstimationsRequired_YN: 'N',
      Text_IncidencesRequired_YN: 'Y',
      otraCosa: 'lo que sea',
    });
    expect(consulta?.cuerpo).toEqual({
      cultureInfo: 'ES',
      Text_StopRequired_YN: 'Y',
      Text_EstimationsRequired_YN: 'Y',
      Text_IncidencesRequired_YN: 'Y',
    });
  });

  it('sin cuerpo, o con valores raros, pide lo mínimo', () => {
    expect(consultaPermitida('POST', ruta)?.cuerpo).toEqual({
      cultureInfo: 'ES',
      Text_StopRequired_YN: 'N',
      Text_EstimationsRequired_YN: 'Y',
      Text_IncidencesRequired_YN: 'N',
    });
    expect(consultaPermitida('POST', ruta, { Text_StopRequired_YN: true })?.cuerpo?.Text_StopRequired_YN).toBe('N');
  });

  it('con y sin avisos son respuestas distintas en la memoria', () => {
    const sin = consultaPermitida('POST', ruta)!;
    const con = consultaPermitida('POST', ruta, { Text_IncidencesRequired_YN: 'Y' })!;
    expect(claveConsulta(sin)).not.toBe(claveConsulta(con));
  });
});

describe('cuánto se guarda', () => {
  it('las paradas cercanas no se guardan: serían ubicaciones retenidas', () => {
    expect(
      consultaPermitida('GET', '/v2/transport/busemtmad/stops/arroundxy/-3.7/40.4/300/')?.guardarMs,
    ).toBe(0);
  });

  it('las llegadas, solo unos segundos', () => {
    expect(consultaPermitida('POST', '/v2/transport/busemtmad/stops/72/arrives/')?.guardarMs).toBe(
      15_000,
    );
  });
});
