// Graba cada minuto lo que anuncia el CRTM en unas paradas de interurbanos, un fichero por día.
// Uso: node grabar.mts <carpeta>   (Node 24: ejecuta TypeScript sin compilar)
// PARADAS y CADA_S cambian las paradas y el ritmo.

import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { leerRespuesta, urlParada } from './crtm.mts';
import type { Muestra } from './crtm.mts';

// Paradas intermedias de varias operadoras y zonas, más 8_17277, que es cabecera de la 212 en un
// sentido y sirve de control: ahí todo debería ser horario.
const PARADAS_POR_DEFECTO = [
  '8_06516', // Collado Villalba, Zoco: 671–691 y nocturnas
  '8_09186', // 691, intermedia
  '8_09208', // 691, intermedia
  '8_17299', // 210, 212, 215
  '8_17277', // 212, cabecera en un sentido
  '8_08250', // 428
  '8_17491', // Arganda, Hospital del Sureste: 313, 322, 330, 350
  '8_06090', // 635
];

const carpeta = process.argv[2] ?? 'datos/crtm';
const paradas = process.env.PARADAS?.split(',').map((p) => p.trim()) ?? PARADAS_POR_DEFECTO;
const cadaMs = Number(process.env.CADA_S ?? 60) * 1000;
const TIMEOUT_MS = 15_000;
// Una consulta detrás de otra, sin ráfagas: el servicio es del CRTM, no nuestro.
const PAUSA_ENTRE_PARADAS_MS = 2_000;
const AGENTE = 'AccessBus (medicion; 1 consulta por parada y minuto; https://accessbus.jmortiz.es)';

const espera = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const dia = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

async function consultar(parada: string): Promise<Muestra> {
  const t = Date.now();
  try {
    const r = await fetch(urlParada(parada), {
      headers: { 'User-Agent': AGENTE },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) return { t, parada, ms: Date.now() - t, error: `HTTP ${r.status}` };
    const json: unknown = await r.json();
    return { t, parada, ms: Date.now() - t, ...leerRespuesta(json) };
  } catch (e) {
    return { t, parada, ms: Date.now() - t, error: e instanceof Error ? e.message : String(e) };
  }
}

let seguir = true;
for (const senal of ['SIGINT', 'SIGTERM'] as const) process.on(senal, () => (seguir = false));

await mkdir(carpeta, { recursive: true });
console.log(`Grabando ${paradas.length} paradas cada ${cadaMs / 1000} s en ${carpeta}`);
while (seguir) {
  const inicio = Date.now();
  for (const parada of paradas) {
    if (!seguir) break;
    const m = await consultar(parada);
    await appendFile(join(carpeta, `crtm-${dia()}.jsonl`), JSON.stringify(m) + '\n');
    if (m.error) console.log(`${new Date(m.t).toISOString()} ${parada}: ${m.error}`);
    await espera(PAUSA_ENTRE_PARADAS_MS);
  }
  await espera(Math.max(0, cadaMs - (Date.now() - inicio)));
}
