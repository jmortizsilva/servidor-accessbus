import type { FastifyInstance, FastifyRequest } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClienteEmt, ErrorEmt } from '../clienteEmt';
import type { ConsultaEmt } from '../rutasEmt';
import { crearServidor, peticionParaRegistro } from '../servidor';

const CLAVE = 'clave-de-prueba';
const pedidas: ConsultaEmt[] = [];
let fallar = false;

const clienteFalso: ClienteEmt = {
  consultar: async (consulta) => {
    if (fallar) throw new ErrorEmt('la EMT no responde');
    pedidas.push(consulta);
    return { code: '00', data: [{ ruta: consulta.ruta }] };
  },
  limpiar: () => {},
  entradasEnMemoria: () => 0,
};

let app: FastifyInstance;

beforeAll(async () => {
  app = await crearServidor({ claveApp: CLAVE, cliente: clienteFalso });
});

afterAll(async () => {
  await app.close();
});

const DETALLE = '/emt/v1/transport/busemtmad/stops/72/detail/';

describe('rutas', () => {
  it('GET / responde salud y qué código corre', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, servicio: 'accessbus' });
  });

  it('sin clave o con otra clave, 401', async () => {
    expect((await app.inject({ method: 'GET', url: DETALLE })).statusCode).toBe(401);
    const otra = await app.inject({ method: 'GET', url: DETALLE, headers: { 'x-app-key': 'otra' } });
    expect(otra.statusCode).toBe(401);
  });

  it('con la clave, devuelve la respuesta de la EMT tal cual', async () => {
    const res = await app.inject({ method: 'GET', url: DETALLE, headers: { 'x-app-key': CLAVE } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      code: '00',
      data: [{ ruta: '/v1/transport/busemtmad/stops/72/detail/' }],
    });
  });

  it('una consulta fuera de la lista, 404, y no llega a la EMT', async () => {
    const antes = pedidas.length;
    const res = await app.inject({
      method: 'GET',
      url: '/emt/v2/mobilitylabs/user/login/',
      headers: { 'x-app-key': CLAVE },
    });
    expect(res.statusCode).toBe(404);
    expect(pedidas.length).toBe(antes);
  });

  it('las llegadas van por POST y con el cuerpo del servidor', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/emt/v2/transport/busemtmad/stops/72/arrives/',
      headers: { 'x-app-key': CLAVE },
      payload: { Text_IncidencesRequired_YN: 'Y', cultureInfo: 'EN' },
    });
    expect(res.statusCode).toBe(200);
    expect(pedidas.at(-1)?.cuerpo).toMatchObject({
      cultureInfo: 'ES',
      Text_IncidencesRequired_YN: 'Y',
    });
  });

  it('la consulta ?… no cambia la ruta que se pide', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `${DETALLE}?x=../../user`,
      headers: { 'x-app-key': CLAVE },
    });
    expect(res.statusCode).toBe(200);
    expect(pedidas.at(-1)?.ruta).toBe('/v1/transport/busemtmad/stops/72/detail/');
  });

  it('si la EMT falla, 502', async () => {
    fallar = true;
    try {
      const res = await app.inject({ method: 'GET', url: DETALLE, headers: { 'x-app-key': CLAVE } });
      expect(res.statusCode).toBe(502);
    } finally {
      fallar = false;
    }
  });

  it('sin clave configurada en el servidor, 503', async () => {
    const sinClave = await crearServidor({ claveApp: undefined, cliente: clienteFalso });
    try {
      const res = await sinClave.inject({
        method: 'GET',
        url: DETALLE,
        headers: { 'x-app-key': 'lo-que-sea' },
      });
      expect(res.statusCode).toBe(503);
    } finally {
      await sinClave.close();
    }
  });
});

// La ruta de la EMT lleva las coordenadas y la parada dentro, no en la consulta.
describe('lo que se anota de cada petición', () => {
  const peticion = (method: string, url: string) =>
    ({ method, url, ip: '203.0.113.7' }) as unknown as FastifyRequest;

  it('de las paradas cercanas, solo el tipo, sin coordenadas', () => {
    const anotado = peticionParaRegistro(
      peticion('GET', '/emt/v2/transport/busemtmad/stops/arroundxy/-3.7038/40.4168/300/'),
    );
    expect(anotado.url).toBe('/emt/cercanas');
    expect(JSON.stringify(anotado)).not.toMatch(/3\.7038|40\.4168/);
  });

  it('de las llegadas, sin el número de parada', () => {
    const anotado = peticionParaRegistro(
      peticion('POST', '/emt/v2/transport/busemtmad/stops/5432/arrives/'),
    );
    expect(anotado.url).toBe('/emt/llegadas');
    expect(JSON.stringify(anotado)).not.toMatch(/5432/);
  });

  it('una consulta no permitida tampoco deja la ruta', () => {
    expect(peticionParaRegistro(peticion('GET', '/emt/v9/lo/que/sea/40.41/')).url).toBe(
      '/emt/no-permitida',
    );
  });

  it('lo que no es de la EMT queda igual', () => {
    expect(peticionParaRegistro(peticion('GET', '/')).url).toBe('/');
  });
});
