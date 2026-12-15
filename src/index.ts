import type { FastifyBaseLogger } from 'fastify';
import { crearClienteEmt } from './clienteEmt';
import { config } from './config';
import { crearServicioCrtm } from './crtm/servicioCrtm';
import { crearServidor } from './servidor';

// Podman manda SIGTERM y espera diez segundos antes del SIGKILL: hay que irse antes.
const MARGEN_APAGADO_MS = 8000;

async function main(): Promise<void> {
  // El servicio de horarios necesita el registro del servidor, que aún no existe al crearlo.
  const servidor: { log?: FastifyBaseLogger } = {};
  const crtm = crearServicioCrtm({
    ...config.crtm,
    registro: {
      info: (datos, mensaje) => servidor.log?.info(datos, mensaje),
      error: (datos, mensaje) => (servidor.log ?? console).error(datos, mensaje),
    },
  });
  const app = await crearServidor({
    claveApp: config.claveApp,
    cliente: crearClienteEmt({ credenciales: config.emt }),
    crtm,
    limitePorMinuto: config.limitePorMinuto,
  });
  servidor.log = app.log;
  await app.listen({ port: config.puerto, host: '0.0.0.0' });
  if (!config.claveApp) {
    app.log.warn('falta APP_KEY_ACCESSBUS: todas las consultas responderán 503');
  }

  let apagando = false;
  const apagar = async (senal: NodeJS.Signals): Promise<void> => {
    if (apagando) return;
    apagando = true;
    app.log.info({ senal }, 'apagando');
    crtm.parar();
    setTimeout(() => process.exit(0), MARGEN_APAGADO_MS).unref();
    try {
      await app.close(); // deja terminar las peticiones en vuelo
    } catch (error) {
      app.log.error(error, 'fallo al apagar; se sale de todas formas');
    }
    process.exit(0);
  };
  for (const senal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(senal, () => void apagar(senal));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
