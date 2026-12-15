// Las rutas: salud en `/`, la consulta a la EMT en `/emt/<ruta de la EMT>` y los horarios de los
// interurbanos en `/crtm/paradas/<código>/salidas`.

import { timingSafeEqual } from 'node:crypto';
import rateLimit from '@fastify/rate-limit';
import Fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ClienteEmt, ErrorEmt } from './clienteEmt';
import type { ServicioCrtm } from './crtm/servicioCrtm';
import { consultaPermitida } from './rutasEmt';
import { infoVersion } from './version';

export const PREFIJO_EMT = '/emt';
export const PREFIJO_CRTM = '/crtm';

function claveCorrecta(recibida: unknown, esperada: string): boolean {
  if (typeof recibida !== 'string') return false;
  const a = Buffer.from(recibida);
  const b = Buffer.from(esperada);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Lo que va después del prefijo, sin la consulta `?…`. */
function rutaPedida(url: string): string {
  return url.split('?')[0].slice(PREFIJO_EMT.length);
}

/**
 * Lo que se anota de cada petición. La ruta de la EMT lleva las coordenadas dentro
 * (`/arroundxy/-3.70/40.41/300/`) y el número de parada, que también dice dónde está alguien, así
 * que de las consultas a la EMT solo se anota el tipo. Por lo mismo, de los interurbanos no se
 * anota la parada.
 */
export function peticionParaRegistro(req: FastifyRequest): Record<string, unknown> {
  const ruta = req.url.split('?')[0];
  let url = ruta;
  if (ruta.startsWith(`${PREFIJO_EMT}/`)) {
    url = `${PREFIJO_EMT}/${consultaPermitida(req.method, rutaPedida(req.url))?.tipo ?? 'no-permitida'}`;
  } else if (ruta.startsWith(`${PREFIJO_CRTM}/`)) {
    const tipo = ruta.endsWith('/salidas') ? 'salidas' : ruta === `${PREFIJO_CRTM}/indice` ? 'indice' : 'otra';
    url = `${PREFIJO_CRTM}/${tipo}`;
  }
  return { method: req.method, url, remoteAddress: req.ip };
}

export async function crearServidor(opciones: {
  claveApp: string | undefined;
  cliente: ClienteEmt;
  crtm?: ServicioCrtm;
  limitePorMinuto?: number;
  ahora?: () => number;
}): Promise<FastifyInstance> {
  const { claveApp, cliente } = opciones;
  const app = Fastify({
    logger: { serializers: { req: peticionParaRegistro } },
    bodyLimit: 10_000,
    // Detrás de Caddy, la IP de verdad viene en X-Forwarded-For; sin esto, el límite por IP
    // contaría a todo el mundo como una sola persona: el propio Caddy.
    trustProxy: true,
  });

  await app.register(rateLimit, {
    max: opciones.limitePorMinuto ?? 300,
    timeWindow: '1 minute',
  });

  // Salud y qué código corre: si `construido` es de antes del despliegue, no ha entrado.
  // `crtm` es la versión del GTFS cargada: si es null, aún no hay horarios de interurbanos.
  app.get('/', async () => ({
    ok: true,
    servicio: 'accessbus',
    ...infoVersion(),
    crtm: opciones.crtm?.version() ?? null,
  }));

  /** Comprueba la clave de la app. Si no vale, responde y devuelve false. */
  function autorizada(request: FastifyRequest, reply: FastifyReply): boolean {
    if (!claveApp) {
      reply.code(503).send({ error: 'servidor sin configurar' });
      return false;
    }
    if (!claveCorrecta(request.headers['x-app-key'], claveApp)) {
      reply.code(401).send({ error: 'clave invalida' });
      return false;
    }
    return true;
  }

  async function atender(request: FastifyRequest, reply: FastifyReply) {
    if (!autorizada(request, reply)) return reply;
    const consulta = consultaPermitida(request.method, rutaPedida(request.url), request.body);
    if (!consulta) {
      return reply.code(404).send({ error: 'consulta no permitida' });
    }
    try {
      return await cliente.consultar(consulta);
    } catch (error) {
      // Sin la ruta: lleva coordenadas o la parada.
      request.log.error(
        { error: error instanceof ErrorEmt ? error.message : error, tipo: consulta.tipo },
        'la EMT fallo',
      );
      return reply.code(502).send({ error: 'el servicio de la EMT no responde' });
    }
  }

  app.get(`${PREFIJO_EMT}/*`, atender);
  app.post(`${PREFIJO_EMT}/*`, atender);

  const ahora = opciones.ahora ?? Date.now;
  app.get<{ Params: { codigo: string } }>(
    `${PREFIJO_CRTM}/paradas/:codigo/salidas`,
    async (request, reply) => {
      if (!autorizada(request, reply)) return reply;
      // Casi todas las paradas del Consorcio tienen cinco cifras, con los ceros a la izquierda
      // ("06516"), pero 362 de Madrid capital tienen de dos a cuatro ("1069"). Se buscan tal
      // cual: rellenar con ceros daría otra parada o ninguna.
      const { codigo } = request.params;
      if (!/^\d{1,5}$/.test(codigo)) {
        return reply.code(400).send({ error: 'parada no valida' });
      }
      const respuesta = opciones.crtm?.salidas(codigo, ahora());
      if (respuesta === undefined) {
        return reply.code(503).send({ error: 'horarios no disponibles' });
      }
      if (respuesta === null) {
        return reply.code(404).send({ error: 'parada desconocida' });
      }
      return respuesta;
    },
  );

  // El índice de líneas y paradas que la app guarda. Con el ETag de lo que ya tiene, 304 y sin
  // datos: la app pregunta cada día y el índice cambia cada varias semanas.
  app.get(`${PREFIJO_CRTM}/indice`, async (request, reply) => {
    if (!autorizada(request, reply)) return reply;
    const indice = opciones.crtm?.indice();
    if (!indice) return reply.code(503).send({ error: 'indice no disponible' });
    reply.header('etag', indice.etag).header('cache-control', 'no-cache');
    if (request.headers['if-none-match'] === indice.etag) return reply.code(304).send();
    reply.type('application/json; charset=utf-8');
    // Ya va comprimido desde que se generó; casi todos los clientes lo aceptan (iOS siempre).
    if (/\bgzip\b/.test(String(request.headers['accept-encoding'] ?? ''))) {
      return reply.header('content-encoding', 'gzip').send(indice.gzip);
    }
    return reply.send(indice.json);
  });

  const limpieza = setInterval(() => cliente.limpiar(), 10 * 60 * 1000);
  limpieza.unref();
  app.addHook('onClose', async () => clearInterval(limpieza));

  return app;
}
