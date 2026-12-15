// Configuración leída del entorno (el docker-compose del VPS la inyecta desde su .env).

import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const config = {
  puerto: Number(process.env.PORT ?? 8080),
  // Clave que AccessBus manda en X-App-Key. Va dentro de la app, así que solo abre las consultas
  // de la lista de `rutasEmt.ts`, nunca la cuenta de la EMT. Sin definir, todo responde 503.
  claveApp: process.env.APP_KEY_ACCESSBUS,
  // Credenciales de MobilityLabs. Viven SOLO aquí: antes iban dentro de la app y cualquiera podía
  // sacarlas. Basta con passKey o con usuario y contraseña; con los dos, se prueba primero el
  // passKey.
  emt: {
    clientId: process.env.EMT_CLIENT_ID,
    passKey: process.env.EMT_PASSKEY,
    email: process.env.EMT_EMAIL,
    password: process.env.EMT_PASSWORD,
  },
  // Peticiones por minuto y por IP. Una persona siguiendo un viaje hace unas pocas por minuto;
  // el margen es para quienes comparten IP (una wifi pública, algunas operadoras móviles).
  limitePorMinuto: Number(process.env.LIMITE_POR_MINUTO ?? 300),
  // Horarios de los interurbanos: el GTFS de datos abiertos del Consorcio (google_transit_M89.zip).
  // Va a una carpeta temporal: tras un reinicio se vuelve a descargar, y así no hace falta volumen.
  crtm: {
    url:
      process.env.CRTM_GTFS_URL ??
      'https://crtm.maps.arcgis.com/sharing/rest/content/items/885399f83408473c8d815e40c5e702b7/data',
    carpeta: process.env.CRTM_CARPETA ?? join(tmpdir(), 'accessbus-crtm'),
    horaRevision: 4,
  },
};
