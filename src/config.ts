// Configuración leída del entorno (el docker-compose del VPS la inyecta desde su .env).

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
};
