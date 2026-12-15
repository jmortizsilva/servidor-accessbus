import { gunzipSync, gzipSync } from 'node:zlib';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClienteEmt, ErrorEmt } from '../clienteEmt';
import type { ServicioCrtm } from '../crtm/servicioCrtm';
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

const JSON_INDICE = Buffer.from('{"version":"20261205","paradas":[]}');
const INDICE = {
  version: '20261205',
  etag: '"20261205-abc"',
  json: JSON_INDICE,
  gzip: gzipSync(JSON_INDICE),
};

describe('horarios de los interurbanos', () => {
  const RESPUESTA = {
    datos: '20261205',
    salidas: [{ linea: '626', destino: 'FINAL', rotulo: 'VILLANUEVA', hora: 1 }],
  };
  let cargados = true;
  const consultadas: string[] = [];
  const crtmFalso: ServicioCrtm = {
    salidas: (codigo) => {
      consultadas.push(codigo);
      if (!cargados) return undefined;
      return codigo === '06516' ? RESPUESTA : null;
    },
    version: () => (cargados ? '20261205' : null),
    indice: () => (cargados ? INDICE : undefined),
    parar: () => {},
  };
  let conCrtm: FastifyInstance;

  beforeAll(async () => {
    conCrtm = await crearServidor({ claveApp: CLAVE, cliente: clienteFalso, crtm: crtmFalso });
  });

  afterAll(async () => {
    await conCrtm.close();
  });

  const pedir = (codigo: string, clave = CLAVE) =>
    conCrtm.inject({
      method: 'GET',
      url: `/crtm/paradas/${codigo}/salidas`,
      headers: clave ? { 'x-app-key': clave } : {},
    });

  it('con la clave, devuelve las salidas', async () => {
    const res = await pedir('06516');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(RESPUESTA);
  });

  it('sin clave, 401', async () => {
    expect((await pedir('06516', '')).statusCode).toBe(401);
  });

  it('un código que no son de una a cinco cifras, 400, y no llega a consultarse', async () => {
    const antes = consultadas.length;
    expect((await pedir('065160')).statusCode).toBe(400);
    expect((await pedir('06516x')).statusCode).toBe(400);
    expect(consultadas.length).toBe(antes);
  });

  // Las paradas de Madrid capital tienen códigos cortos en el GTFS ("1069"): con la regla de
  // cinco cifras daban 400 y la app no podía enseñar sus horarios.
  it('un código corto se consulta tal cual, sin rellenar con ceros', async () => {
    await pedir('1069');
    expect(consultadas.at(-1)).toBe('1069');
  });

  it('una parada que no está en el GTFS, 404', async () => {
    expect((await pedir('99999')).statusCode).toBe(404);
  });

  it('sin horarios cargados todavía, 503, y la salud lo dice', async () => {
    cargados = false;
    try {
      expect((await pedir('06516')).statusCode).toBe(503);
      expect((await conCrtm.inject({ method: 'GET', url: '/' })).json().crtm).toBeNull();
    } finally {
      cargados = true;
    }
    expect((await conCrtm.inject({ method: 'GET', url: '/' })).json().crtm).toBe('20261205');
  });

  const pedirIndice = (cabeceras: Record<string, string> = {}, clave = CLAVE) =>
    conCrtm.inject({
      method: 'GET',
      url: '/crtm/indice',
      headers: { 'x-app-key': clave, ...cabeceras },
    });

  it('da el índice comprimido, con su ETag', async () => {
    const res = await pedirIndice({ 'accept-encoding': 'gzip, deflate' });
    expect(res.statusCode).toBe(200);
    expect(res.headers.etag).toBe(INDICE.etag);
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(res.rawPayload).toString()).toBe(JSON_INDICE.toString());
  });

  it('sin gzip, lo da sin comprimir', async () => {
    const res = await pedirIndice();
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.json()).toEqual({ version: '20261205', paradas: [] });
  });

  it('si la app ya tiene ese índice, 304 sin datos', async () => {
    const res = await pedirIndice({ 'if-none-match': INDICE.etag });
    expect(res.statusCode).toBe(304);
    expect(res.rawPayload.length).toBe(0);
  });

  it('el índice también pide la clave, y sin índice todavía, 503', async () => {
    expect((await pedirIndice({}, '')).statusCode).toBe(401);
    cargados = false;
    try {
      expect((await pedirIndice()).statusCode).toBe(503);
    } finally {
      cargados = true;
    }
  });

  it('en el registro no queda el número de parada', () => {
    const anotado = peticionParaRegistro({
      method: 'GET',
      url: '/crtm/paradas/06516/salidas',
      ip: '203.0.113.7',
    } as unknown as FastifyRequest);
    expect(anotado.url).toBe('/crtm/salidas');
    expect(JSON.stringify(anotado)).not.toMatch(/06516/);
  });
});
