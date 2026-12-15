// Mantiene en memoria los horarios de los interurbanos y el índice de líneas y paradas que
// descarga la app: baja el GTFS del Consorcio al arrancar y cada noche, y solo lo vuelve a leer si
// ha cambiado.
//
// Si una descarga o una lectura falla, se sigue con lo que había: unos horarios de ayer son mejores
// que ninguno. Mientras no se haya cargado ninguno, las consultas responden 503. Lo mismo con el
// índice, que además necesita la capa de municipios del Consorcio: si esa falla, se usan los
// municipios de la vez anterior, y si no los hay, se sigue con el índice anterior.

import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { GtfsLeido, leerGtfs } from './gtfs';
import { Horarios, Salida, proximasSalidas } from './horarios';
import { consultarMunicipios, municipioDe, municipiosSinNombre } from './municipios';
import { msHastaHora } from './tiempo';

export interface RespuestaSalidas {
  /** Versión del GTFS del que salen los horarios ("20261205"). */
  datos: string;
  salidas: Salida[];
}

/** El índice ya serializado, tal cual se manda: se prepara una vez, no en cada petición. */
export interface IndicePublicado {
  version: string;
  /** Cambia si cambia el contenido, aunque sea la misma versión del GTFS. */
  etag: string;
  json: Buffer;
  gzip: Buffer;
}

export interface ServicioCrtm {
  /** `undefined` si aún no hay horarios cargados; `null` si la parada no está en el GTFS. */
  salidas(codigo: string, ahora: number): RespuestaSalidas | null | undefined;
  /** Versión cargada, para la ruta de salud. */
  version(): string | null;
  /** El índice para la app, o `undefined` si aún no se ha podido generar. */
  indice(): IndicePublicado | undefined;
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
  /** Código del INE de cada parada; por defecto, la capa ArcGIS del Consorcio. */
  municipios?: () => Promise<Map<string, string>>;
}

/** Sin índice al día, se reintenta cada hora: depende de un servicio de fuera que puede tardar. */
const REINTENTO_INDICE_MS = 60 * 60 * 1000;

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
  const pedirMunicipios = opciones.municipios ?? (() => consultarMunicipios());
  let horarios: Horarios | undefined;
  let indice: IndicePublicado | undefined;
  let municipios: Map<string, string> | undefined;
  let huellaCargada: string | undefined;
  let temporizador: NodeJS.Timeout | undefined;
  let parado = false;

  const indiceAlDia = () => indice !== undefined && indice.version === horarios?.version;

  async function publicarIndice(leido: GtfsLeido): Promise<void> {
    try {
      municipios = await pedirMunicipios();
      const sinNombre = municipiosSinNombre(municipios);
      if (sinNombre.length > 0) {
        registro.info({ municipios: sinNombre }, 'municipios que faltan en municipiosIne.json');
      }
    } catch (error) {
      if (!municipios) throw error;
      registro.error(
        { error: error instanceof Error ? error.message : String(error) },
        'no se pudo consultar los municipios; se usan los de la vez anterior',
      );
    }
    const conocidos = municipios;
    const generado = new Date(ahora()).toISOString().slice(0, 10);
    const datos = leido.indice.terminar((codigo) => municipioDe(conocidos, codigo), generado);
    const json = Buffer.from(JSON.stringify(datos));
    const huella = createHash('sha256').update(json).digest('hex').slice(0, 12);
    indice = { version: datos.version, etag: `"${datos.version}-${huella}"`, json, gzip: gzipSync(json) };
    registro.info(
      { version: datos.version, lineas: datos.lineas.length, paradas: datos.paradas.length, kb: Math.round(indice.gzip.length / 1024) },
      'índice de interurbanos generado',
    );
  }

  async function actualizar(): Promise<void> {
    const inicio = ahora();
    try {
      await mkdir(opciones.carpeta, { recursive: true });
      const huella = await descargar(opciones.url, temporal, pedir);
      if (huella === huellaCargada) {
        await rm(temporal, { force: true });
        registro.info({ version: horarios?.version }, 'GTFS del Consorcio sin cambios');
        // El GTFS no ha cambiado, pero la última vez no se pudo hacer el índice: se vuelve a leer
        // el que ya está guardado.
        if (!indiceAlDia()) await publicarIndice(await leerGtfs(fichero));
        return;
      }
      const leido = await leerGtfs(temporal);
      await rename(temporal, fichero);
      horarios = leido.horarios;
      huellaCargada = huella;
      registro.info(
        { version: horarios.version, recorridos: horarios.recorridos.length, ms: ahora() - inicio },
        'GTFS del Consorcio cargado',
      );
      await publicarIndice(leido);
    } catch (error) {
      await rm(temporal, { force: true }).catch(() => {});
      registro.error(
        { error: error instanceof Error ? error.message : String(error) },
        !horarios
          ? 'no se pudo cargar el GTFS'
          : indiceAlDia()
            ? 'no se pudo actualizar el GTFS; sigue el anterior'
            : 'no se pudo generar el índice de interurbanos',
      );
    }
  }

  function programar(): void {
    if (parado) return;
    // Sin horarios, se reintenta en diez minutos en vez de esperar a la noche.
    const espera = !horarios
      ? 10 * 60 * 1000
      : !indiceAlDia()
        ? REINTENTO_INDICE_MS
        : msHastaHora(ahora(), opciones.horaRevision);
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
    indice: () => indice,
    parar() {
      parado = true;
      if (temporizador) clearTimeout(temporizador);
    },
  };
}
