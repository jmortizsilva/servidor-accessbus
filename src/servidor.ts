// Las rutas: salud en `/` y la consulta a la EMT en `/emt/<ruta de la EMT>`.

import { timingSafeEqual } from 'node:crypto';
import rateLimit from '@fastify/rate-limit';
import Fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ClienteEmt, ErrorEmt } from './clienteEmt';
import { consultaPermitida } from './rutasEmt';
import { infoVersion } from './version';

export const PREFIJO_EMT = '/emt';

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
 * que de las consultas a la EMT solo se anota el tipo.
 */
export function peticionParaRegistro(req: FastifyRequest): Record<string, unknown> {
  const ruta = req.url.split('?')[0];
  const url = ruta.startsWith(`${PREFIJO_EMT}/`)
    ? `${PREFIJO_EMT}/${consultaPermitida(req.method, rutaPedida(req.url))?.tipo ?? 'no-permitida'}`
    : ruta;
  return { method: req.method, url, remoteAddress: req.ip };
}

export async function crearServidor(opciones: {
  claveApp: string | undefined;
  cliente: ClienteEmt;
  limitePorMinuto?: number;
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
  app.get('/', async () => ({ ok: true, servicio: 'accessbus', ...infoVersion() }));

  async function atender(request: FastifyRequest, reply: FastifyReply) {
    if (!claveApp) {
      return reply.code(503).send({ error: 'servidor sin configurar' });
    }
    if (!claveCorrecta(request.headers['x-app-key'], claveApp)) {
      return reply.code(401).send({ error: 'clave invalida' });
    }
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

  const limpieza = setInterval(() => cliente.limpiar(), 10 * 60 * 1000);
  limpieza.unref();
  app.addHook('onClose', async () => clearInterval(limpieza));

  return app;
}
