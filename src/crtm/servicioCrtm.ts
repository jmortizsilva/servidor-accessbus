// Mantiene en memoria los horarios de los interurbanos: descarga el GTFS del Consorcio al arrancar
// y cada noche, y solo lo vuelve a leer si ha cambiado.
//
// Si una descarga o una lectura falla, se sigue con lo que había: unos horarios de ayer son mejores
// que ninguno. Mientras no se haya cargado ninguno, las consultas responden 503.

import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { leerGtfs } from './gtfs';
import { Horarios, Salida, proximasSalidas } from './horarios';
import { msHastaHora } from './tiempo';

export interface RespuestaSalidas {
  /** Versión del GTFS del que salen los horarios ("20261205"). */
  datos: string;
  salidas: Salida[];
}

export interface ServicioCrtm {
  /** `undefined` si aún no hay horarios cargados; `null` si la parada no está en el GTFS. */
  salidas(codigo: string, ahora: number): RespuestaSalidas | null | undefined;
  /** Versión cargada, para la ruta de salud. */
  version(): string | null;
  parar(): void;
}

interface Registro {
  info(datos: object, mensaje: string): void;
  error(datos: object, mensaje: string): void;
}

export interface OpcionesServicioCrtm {
  url: string;
  carpeta: string;
  /** Hora de Madrid a la que se busca un GTFS nuevo cada día. */
  horaRevision: number;
  registro: Registro;
  ahora?: () => number;
  descargar?: typeof fetch;
}

/** Descarga a un fichero temporal y devuelve su huella; el fichero bueno solo se sustituye después. */
async function descargar(url: string, destino: string, pedir: typeof fetch): Promise<string> {
  const respuesta = await pedir(url, { signal: AbortSignal.timeout(5 * 60 * 1000) });
  if (!respuesta.ok || !respuesta.body) {
    throw new Error(`el Consorcio respondió ${respuesta.status}`);
  }
  const huella = createHash('sha256');
  const flujo = Readable.fromWeb(respuesta.body as ReadableStream<Uint8Array>);
  flujo.on('data', (trozo: Buffer) => huella.update(trozo));
  await pipeline(flujo, createWriteStream(destino));
  return huella.digest('hex');
}

export function crearServicioCrtm(opciones: OpcionesServicioCrtm): ServicioCrtm {
  const ahora = opciones.ahora ?? Date.now;
  const pedir = opciones.descargar ?? fetch;
  const { registro } = opciones;
  const fichero = join(opciones.carpeta, 'gtfs.zip');
  const temporal = join(opciones.carpeta, 'gtfs.descarga');
  let horarios: Horarios | undefined;
  let huellaCargada: string | undefined;
  let temporizador: NodeJS.Timeout | undefined;
  let parado = false;

  async function actualizar(): Promise<void> {
    const inicio = ahora();
    try {
      await mkdir(opciones.carpeta, { recursive: true });
      const huella = await descargar(opciones.url, temporal, pedir);
      if (huella === huellaCargada) {
        await rm(temporal, { force: true });
        registro.info({ version: horarios?.version }, 'GTFS del Consorcio sin cambios');
        return;
      }
      const nuevos = await leerGtfs(temporal);
      await rename(temporal, fichero);
      horarios = nuevos;
      huellaCargada = huella;
      registro.info(
        { version: nuevos.version, recorridos: nuevos.recorridos.length, ms: ahora() - inicio },
        'GTFS del Consorcio cargado',
      );
    } catch (error) {
      await rm(temporal, { force: true }).catch(() => {});
      registro.error(
        { error: error instanceof Error ? error.message : String(error) },
        horarios ? 'no se pudo actualizar el GTFS; sigue el anterior' : 'no se pudo cargar el GTFS',
      );
    }
  }

  function programar(): void {
    if (parado) return;
    // Sin horarios, se reintenta en diez minutos en vez de esperar a la noche.
    const espera = horarios ? msHastaHora(ahora(), opciones.horaRevision) : 10 * 60 * 1000;
    temporizador = setTimeout(() => void actualizar().finally(programar), espera);
    temporizador.unref();
  }

  void actualizar().finally(programar);

  return {
    salidas(codigo, momento) {
      if (!horarios) return undefined;
      const salidas = proximasSalidas(horarios, codigo, momento);
      return salidas ? { datos: horarios.version, salidas } : null;
    },
    version: () => horarios?.version ?? null,
    parar() {
      parado = true;
      if (temporizador) clearTimeout(temporizador);
    },
  };
}
