// Lectura del ZIP del GTFS: abre cada fichero que hace falta y pasa sus filas a los dos
// constructores, el de los horarios y el del índice de la app, en una sola pasada.
// `shapes.txt` (los trazados, unos 200 MB) ni se descomprime.

import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import yauzl from 'yauzl';
import { columnas, partirLineaCsv } from './csv';
import { ConstructorHorarios, Horarios } from './horarios';
import { ConstructorIndice } from './indice';
import { segundosGtfs } from './tiempo';

interface Constructores {
  horarios: ConstructorHorarios;
  indice: ConstructorIndice;
}

type Lector = (campo: (nombre: string) => string, c: Constructores) => void;

const DIAS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

const LECTORES: Record<string, Lector> = {
  'feed_info.txt': (f, c) => {
    c.horarios.ponerVersion(f('feed_version'));
    c.indice.ponerVersion(f('feed_version'));
  },
  'routes.txt': (f, c) => {
    c.horarios.linea(f('route_id'), f('route_short_name'));
    c.indice.linea(f('route_id'), f('route_short_name'), f('route_long_name'));
  },
  'stops.txt': (f, c) => {
    c.horarios.parada(f('stop_id'), f('stop_code'));
    c.indice.parada(
      f('stop_id'),
      f('stop_code'),
      f('stop_name'),
      Number(f('stop_lat')),
      Number(f('stop_lon')),
      f('location_type'),
    );
  },
  'calendar.txt': (f, c) =>
    c.horarios.calendario(
      f('service_id'),
      DIAS.map((d) => f(d) === '1'),
      f('start_date'),
      f('end_date'),
    ),
  'calendar_dates.txt': (f, c) =>
    c.horarios.excepcion(f('service_id'), f('date'), f('exception_type')),
  'trips.txt': (f, c) => {
    c.horarios.viaje(
      f('trip_id'),
      f('route_id'),
      f('service_id'),
      f('direction_id'),
      f('trip_headsign'),
      f('trip_short_name'),
    );
    c.indice.viajeLeido(f('trip_id'), f('route_id'), f('direction_id'), f('trip_short_name'));
  },
  'stop_times.txt': (f, c) => {
    c.horarios.paso(
      f('trip_id'),
      f('stop_id'),
      Number(f('stop_sequence')),
      segundosGtfs(f('departure_time') || f('arrival_time')),
    );
    c.indice.paso(f('trip_id'), f('stop_id'), Number(f('stop_sequence')));
  },
};

async function leerCsv(flujo: Readable, lector: Lector, c: Constructores): Promise<void> {
  let indices: Map<string, number> | undefined;
  let campos: string[] = [];
  const campo = (nombre: string): string => {
    const i = indices?.get(nombre);
    return i === undefined ? '' : (campos[i] ?? '').trim();
  };
  for await (const linea of createInterface({ input: flujo, crlfDelay: Infinity })) {
    if (!indices) {
      indices = columnas(linea);
      continue;
    }
    if (!linea.trim()) continue;
    campos = partirLineaCsv(linea);
    lector(campo, c);
  }
}

function abrir(ruta: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) =>
    yauzl.open(ruta, { lazyEntries: true, autoClose: true }, (error, zip) =>
      error ? reject(error) : resolve(zip),
    ),
  );
}

function flujoDe(zip: yauzl.ZipFile, entrada: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) =>
    zip.openReadStream(entrada, (error, flujo) => (error ? reject(error) : resolve(flujo))),
  );
}

export interface GtfsLeido {
  horarios: Horarios;
  /** Lo necesario para el índice de la app; falta el municipio de cada parada. */
  indice: ConstructorIndice;
}

/** Lee el GTFS entero. Falla si falta alguno de los ficheros imprescindibles. */
export async function leerGtfs(ruta: string): Promise<GtfsLeido> {
  const constructor: Constructores = {
    horarios: new ConstructorHorarios(),
    indice: new ConstructorIndice(),
  };
  const leidos = new Set<string>();
  const zip = await abrir(ruta);
  await new Promise<void>((resolve, reject) => {
    zip.on('error', reject);
    zip.on('end', () => resolve());
    zip.on('entry', (entrada: yauzl.Entry) => {
      const nombre = entrada.fileName.split('/').pop() ?? '';
      const lector = LECTORES[nombre];
      if (!lector) {
        zip.readEntry();
        return;
      }
      flujoDe(zip, entrada)
        .then((flujo) => leerCsv(flujo, lector, constructor))
        .then(() => {
          leidos.add(nombre);
          zip.readEntry();
        })
        .catch((error) => {
          zip.close();
          reject(error);
        });
    });
    zip.readEntry();
  });
  const faltan = ['routes.txt', 'stops.txt', 'trips.txt', 'stop_times.txt'].filter(
    (n) => !leidos.has(n),
  );
  if (faltan.length > 0) throw new Error(`al GTFS le falta ${faltan.join(', ')}`);
  if (!leidos.has('calendar.txt') && !leidos.has('calendar_dates.txt')) {
    throw new Error('al GTFS le faltan los calendarios');
  }
  return { horarios: constructor.horarios.terminar(), indice: constructor.indice };
}
