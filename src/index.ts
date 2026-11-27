import { crearClienteEmt } from './clienteEmt';
import { config } from './config';
import { crearServidor } from './servidor';

// Podman manda SIGTERM y espera diez segundos antes del SIGKILL: hay que irse antes.
const MARGEN_APAGADO_MS = 8000;

async function main(): Promise<void> {
  const app = await crearServidor({
    claveApp: config.claveApp,
    cliente: crearClienteEmt({ credenciales: config.emt }),
    limitePorMinuto: config.limitePorMinuto,
  });
  await app.listen({ port: config.puerto, host: '0.0.0.0' });
  if (!config.claveApp) {
    app.log.warn('falta APP_KEY_ACCESSBUS: todas las consultas responderán 503');
  }

  let apagando = false;
  const apagar = async (senal: NodeJS.Signals): Promise<void> => {
    if (apagando) return;
    apagando = true;
    app.log.info({ senal }, 'apagando');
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
