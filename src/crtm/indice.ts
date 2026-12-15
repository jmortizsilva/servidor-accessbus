// Índice de líneas, recorridos y paradas de los interurbanos que descarga la app. Sale del mismo
// GTFS que los horarios: quien lee el ZIP le va pasando las filas a ConstructorIndice, y
// construirIndice arma el JSON. Todo es lógica pura; el municipio de cada parada lo trae quien
// llama (de la capa ArcGIS del Consorcio, ver municipios.ts).
//
// La app lee este formato tal cual (src/data/interurbanos.ts en AccessBus): si cambia aquí, hay
// que cambiarlo allí.

import { rotuloViaje } from './horarios';

export interface IndiceInterurbanos {
  /** Día en que se generó ("2026-12-15"). */
  generado: string;
  /** Versión del GTFS (`feed_version`). */
  version: string;
  municipios: string[];
  /** [código, nombre, lat, lon, municipio (-1 si no se sabe)] */
  paradas: [string, string, number, number, number][];
  /** [nombre, nombre largo, sentidos: [rótulo, paradas del recorrido principal][]] */
  lineas: [string, string, [string, number[]][]][];
  /** Por parada, pares seguidos [línea, sentido] de lo que sale de ella. */
  pasan: number[][];
}

interface LineaLeida {
  id: string;
  nombre: string;
  nombreLargo: string;
}

interface ParadaLeida {
  id: string;
  codigo: string;
  nombre: string;
  lat: number;
  lon: number;
}

interface ViajeLeido {
  ruta: string;
  sentido: string;
  nombre: string;
  /** Secuencia y parada, seguidas: [secuencia, parada, secuencia, parada…]. */
  pasos: (number | string)[];
}

/** El INE pone el artículo al final: "Rozas de Madrid, Las" pasa a "Las Rozas de Madrid". */
export function nombreMunicipio(nombreIne: string): string {
  const m = /^(.*), (El|La|Los|Las)$/.exec(nombreIne.trim());
  return m ? `${m[2]} ${m[1]}` : nombreIne.trim();
}

const RADIO_MUNICIPIO_M = 300;

function metrosEntre(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}

/** Cinco decimales son un metro: de sobra para una parada, y el fichero ocupa menos. */
function redondear(grados: number): number {
  return Math.round(grados * 1e5) / 1e5;
}

/** El valor que más se repite; a igualdad, el primero que apareció. */
function masRepetido(valores: string[]): string | undefined {
  const cuenta = new Map<string, number>();
  for (const v of valores) cuenta.set(v, (cuenta.get(v) ?? 0) + 1);
  let mejor: string | undefined;
  let max = 0;
  for (const [v, n] of cuenta) {
    if (n > max) {
      mejor = v;
      max = n;
    }
  }
  return mejor;
}

/** Va recibiendo las filas del GTFS, en cualquier orden. */
export class ConstructorIndice {
  version = '';
  private lineas: LineaLeida[] = [];
  private paradas: ParadaLeida[] = [];
  private viajes = new Map<string, ViajeLeido>();

  private viaje(id: string): ViajeLeido {
    let v = this.viajes.get(id);
    if (!v) {
      v = { ruta: '', sentido: '', nombre: '', pasos: [] };
      this.viajes.set(id, v);
    }
    return v;
  }

  ponerVersion(version: string): void {
    if (version && !this.version) this.version = version;
  }

  linea(id: string, nombre: string, nombreLargo: string): void {
    this.lineas.push({ id, nombre, nombreLargo });
  }

  /** Solo las paradas de verdad: las estaciones y los accesos (`location_type` 1 o 2) no. */
  parada(id: string, codigo: string, nombre: string, lat: number, lon: number, tipo: string): void {
    if (tipo && tipo !== '0') return;
    this.paradas.push({ id, codigo, nombre, lat, lon });
  }

  viajeLeido(id: string, ruta: string, sentido: string, nombre: string): void {
    const v = this.viaje(id);
    v.ruta = ruta;
    v.sentido = sentido;
    v.nombre = nombre;
  }

  paso(viaje: string, parada: string, secuencia: number): void {
    this.viaje(viaje).pasos.push(secuencia, parada);
  }

  /** Arma el índice. `municipioDeParada` da el nombre del municipio por código de parada. */
  terminar(
    municipioDeParada: (codigo: string) => string | undefined,
    generado: string,
  ): IndiceInterurbanos {
    const pasos = new Map<string, [number, string][]>();
    const viajes: { id: string; ruta: string; sentido: string; nombre: string }[] = [];
    for (const [id, v] of this.viajes) {
      if (!v.ruta) continue;
      const lista: [number, string][] = [];
      for (let i = 0; i < v.pasos.length; i += 2) {
        lista.push([v.pasos[i] as number, v.pasos[i + 1] as string]);
      }
      pasos.set(id, lista);
      viajes.push({ id, ruta: v.ruta, sentido: v.sentido, nombre: v.nombre });
    }
    return construirIndice({
      lineas: this.lineas,
      paradas: this.paradas,
      viajes,
      pasos,
      municipioDeParada,
      version: this.version,
      generado,
    });
  }
}

export interface DatosIndice {
  lineas: LineaLeida[];
  paradas: ParadaLeida[];
  viajes: { id: string; ruta: string; sentido: string; nombre: string }[];
  /** Por viaje, [secuencia, stop_id] de stop_times.txt. */
  pasos: Map<string, [number, string][]>;
  municipioDeParada: (codigo: string) => string | undefined;
  version: string;
  generado: string;
}

interface Recorrido {
  paradas: string[];
  rotulos: string[];
}

interface Grupo {
  ruta: string;
  sentido: string;
  recorridos: Map<string, Recorrido>;
}

export function construirIndice(datos: DatosIndice): IndiceInterurbanos {
  const lineaPorId = new Map(datos.lineas.map((l) => [l.id, l]));
  const paradaPorId = new Map(datos.paradas.map((p) => [p.id, p]));

  // Por línea y sentido, los recorridos distintos (secuencia de paradas) con sus viajes.
  const grupos = new Map<string, Grupo>();
  for (const v of datos.viajes) {
    const linea = lineaPorId.get(v.ruta);
    const pasos = datos.pasos.get(v.id);
    if (!linea || !pasos || pasos.length < 2) continue;
    const orden = [...pasos].sort((a, b) => a[0] - b[0]).map(([, id]) => id);
    if (orden.some((id) => !paradaPorId.has(id))) continue;
    const claveGrupo = `${v.ruta}|${v.sentido}`;
    let grupo = grupos.get(claveGrupo);
    if (!grupo) {
      grupo = { ruta: v.ruta, sentido: v.sentido, recorridos: new Map() };
      grupos.set(claveGrupo, grupo);
    }
    const claveRecorrido = orden.join(',');
    let r = grupo.recorridos.get(claveRecorrido);
    if (!r) {
      r = { paradas: orden, rotulos: [] };
      grupo.recorridos.set(claveRecorrido, r);
    }
    r.rotulos.push(rotuloViaje(v.nombre, linea.nombre));
  }

  // Solo entran las paradas por las que pasa algún viaje, también las finales.
  const usadas = new Set<string>();
  for (const g of grupos.values()) {
    for (const r of g.recorridos.values()) for (const id of r.paradas) usadas.add(id);
  }
  const paradas = datos.paradas
    .filter((p) => usadas.has(p.id))
    .sort((a, b) => a.codigo.localeCompare(b.codigo));
  const indiceParada = new Map(paradas.map((p, i) => [p.id, i]));

  const nombresMunicipio = paradas.map((p) => datos.municipioDeParada(p.codigo) ?? '');
  // Las paradas nuevas tardan en llegar a la capa de municipios del Consorcio. Para esas, el de
  // la parada conocida más cercana, si está al lado; si no, se quedan sin municipio.
  paradas.forEach((p, i) => {
    if (nombresMunicipio[i]) return;
    let mejor = '';
    let distancia = RADIO_MUNICIPIO_M;
    paradas.forEach((q, j) => {
      if (!nombresMunicipio[j] || j === i) return;
      const d = metrosEntre(p.lat, p.lon, q.lat, q.lon);
      if (d <= distancia && datos.municipioDeParada(q.codigo)) {
        mejor = nombresMunicipio[j];
        distancia = d;
      }
    });
    nombresMunicipio[i] = mejor;
  });
  const municipios = [...new Set(nombresMunicipio.filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'es'),
  );
  const indiceMunicipio = new Map(municipios.map((m, i) => [m, i]));

  const porRuta = new Map<string, Grupo[]>();
  for (const g of grupos.values()) {
    const lista = porRuta.get(g.ruta) ?? [];
    lista.push(g);
    porRuta.set(g.ruta, lista);
  }

  const lineas: IndiceInterurbanos['lineas'] = [];
  const pasan: [number, number][][] = paradas.map(() => []);
  for (const [ruta, gs] of porRuta) {
    const linea = lineaPorId.get(ruta)!;
    gs.sort((a, b) => a.sentido.localeCompare(b.sentido));
    const indiceLinea = lineas.length;
    const sentidos = gs.map((g, indiceSentido): [string, number[]] => {
      const recorridos = [...g.recorridos.values()];
      // El recorrido que se enseña es el que más viajes hace. Las variantes (por una
      // urbanización, sin pasar por un sitio) no se enseñan en la línea, pero sus paradas sí
      // cuentan en `pasan`, para que cada parada diga todas las líneas que salen de ella.
      const principal = recorridos.reduce((a, b) => (b.rotulos.length > a.rotulos.length ? b : a));
      for (const r of recorridos) {
        // La última parada no cuenta: ahí el autobús termina.
        for (const id of r.paradas.slice(0, -1)) {
          const lista = pasan[indiceParada.get(id)!];
          if (!lista.some(([l, s]) => l === indiceLinea && s === indiceSentido)) {
            lista.push([indiceLinea, indiceSentido]);
          }
        }
      }
      return [
        masRepetido(principal.rotulos) ?? '',
        principal.paradas.map((id) => indiceParada.get(id)!),
      ];
    });
    lineas.push([linea.nombre, linea.nombreLargo, sentidos]);
  }

  return {
    generado: datos.generado,
    version: datos.version,
    municipios,
    paradas: paradas.map((p, i) => {
      const m = indiceMunicipio.get(nombresMunicipio[i]);
      return [p.codigo, p.nombre, redondear(p.lat), redondear(p.lon), m === undefined ? -1 : m];
    }),
    lineas,
    pasan: pasan.map((lista) => lista.flat()),
  };
}
