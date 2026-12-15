// Horarios de los interurbanos, a partir del GTFS del Consorcio, y cálculo de las próximas salidas
// de una parada. Todo es lógica pura: quien lee el ZIP le va pasando las filas.
//
// El GTFS tiene 1,4 millones de pasos por parada (GTFS del 2026-12-05). Guardarlos uno a uno
// ocuparía cientos de MB, pero casi todos los viajes de una línea repiten las mismas paradas con
// los mismos tiempos entre ellas. Se guarda cada "recorrido" (paradas y desfases desde la salida)
// una vez, y de cada viaje solo su hora de salida y su servicio: quedan unos 4.600 recorridos.

import { Servicio, servicioActivo, servicioVacio } from './calendario';
import { fechaMadrid, inicioDiaServicio, sumarDias } from './tiempo';

interface Recorrido {
  /** Nombre público de la línea ("626", "N303"). */
  linea: string;
  destino: string;
  rotulo: string;
  /** Salida de cada viaje, en segundos desde el inicio del día de servicio, y su servicio. */
  salidas: number[];
  servicios: number[];
}

interface Paso {
  recorrido: number;
  /** Segundos desde la salida del viaje hasta que pasa por la parada. */
  desfase: number;
}

export interface Horarios {
  /** Versión del GTFS (`feed_version`), para saber de qué día son los datos. */
  version: string;
  recorridos: Recorrido[];
  servicios: Servicio[];
  /** Por código de parada ("06516"), los recorridos que salen de ella. */
  pasos: Map<string, Paso[]>;
  /** Todas las paradas del GTFS, también las que solo son final de línea. */
  paradas: Set<string>;
  /** La hora más tardía del GTFS, en segundos: dice cuántos días atrás hay que mirar. */
  maxSegundos: number;
}

export interface Salida {
  linea: string;
  /** Parada final del viaje ("INTERCAMBIADOR DE MONCLOA"). */
  destino: string;
  /** Hacia dónde va y por dónde, como lo rotula el autobús ("MADRID (Moncloa) por Urb. Montellano"). */
  rotulo: string;
  /** Hora prevista, en milisegundos. Es la del horario: el Consorcio no da tiempo real usable. */
  hora: number;
}

interface ViajeLeido {
  ruta: number;
  sentido: string;
  destino: string;
  rotulo: string;
  servicio: number;
  /** Pasos en bruto: secuencia, parada y segundos, seguidos. */
  pasos: number[];
}

/**
 * El rótulo del autobús sale de `trip_short_name`, que trae delante la línea y a veces un código
 * de tipo de día: "lv 658A MADRID (Moncloa)", "sdf 573 BOADILLA (por urb. Montepríncipe)". Se
 * quitan los dos. Si no queda nada, rótulo vacío.
 */
export function rotuloViaje(nombre: string, linea: string): string {
  const palabras = nombre.trim().split(/\s+/).filter(Boolean);
  while (palabras.length > 0 && /^[a-z.]+$/.test(palabras[0])) palabras.shift();
  if (palabras[0] === linea) palabras.shift();
  return palabras.join(' ');
}

/** Va recibiendo las filas del GTFS, en cualquier orden, y al final arma los horarios. */
export class ConstructorHorarios {
  private version = '';
  private nombresRuta: string[] = [];
  private indiceRuta = new Map<string, number>();
  private servicios: Servicio[] = [];
  private indiceServicio = new Map<string, number>();
  private paradas: string[] = [];
  private indiceParada = new Map<string, number>();
  private viajes: ViajeLeido[] = [];
  private indiceViaje = new Map<string, number>();

  private numRuta(id: string): number {
    let i = this.indiceRuta.get(id);
    if (i === undefined) {
      i = this.nombresRuta.push('') - 1;
      this.indiceRuta.set(id, i);
    }
    return i;
  }

  private numServicio(id: string): number {
    let i = this.indiceServicio.get(id);
    if (i === undefined) {
      i = this.servicios.push(servicioVacio()) - 1;
      this.indiceServicio.set(id, i);
    }
    return i;
  }

  private numParada(id: string): number {
    let i = this.indiceParada.get(id);
    if (i === undefined) {
      i = this.paradas.push('') - 1;
      this.indiceParada.set(id, i);
    }
    return i;
  }

  private leido(id: string): ViajeLeido {
    let i = this.indiceViaje.get(id);
    if (i === undefined) {
      i = this.viajes.push({ ruta: -1, sentido: '', destino: '', rotulo: '', servicio: -1, pasos: [] }) - 1;
      this.indiceViaje.set(id, i);
    }
    return this.viajes[i];
  }

  ponerVersion(version: string): void {
    if (version && !this.version) this.version = version;
  }

  linea(routeId: string, nombre: string): void {
    this.nombresRuta[this.numRuta(routeId)] = nombre;
  }

  /** `stop_code` es el código público ("06516"); los pasos usan el interno (`stop_id`). */
  parada(stopId: string, codigo: string): void {
    this.paradas[this.numParada(stopId)] = codigo;
  }

  calendario(serviceId: string, dias: boolean[], desde: string, hasta: string): void {
    const s = this.servicios[this.numServicio(serviceId)];
    s.dias = dias.reduce((bits, activo, i) => (activo ? bits | (1 << i) : bits), 0);
    s.desde = desde;
    s.hasta = hasta;
  }

  excepcion(serviceId: string, fecha: string, tipo: string): void {
    const s = this.servicios[this.numServicio(serviceId)];
    if (tipo === '1') s.altas.add(fecha);
    else if (tipo === '2') s.bajas.add(fecha);
  }

  viaje(
    tripId: string,
    routeId: string,
    serviceId: string,
    sentido: string,
    destino: string,
    nombre: string,
  ): void {
    const v = this.leido(tripId);
    v.ruta = this.numRuta(routeId);
    v.servicio = this.numServicio(serviceId);
    v.sentido = sentido;
    v.destino = destino;
    v.rotulo = nombre;
  }

  paso(tripId: string, stopId: string, secuencia: number, segundos: number): void {
    this.leido(tripId).pasos.push(secuencia, this.numParada(stopId), segundos);
  }

  terminar(): Horarios {
    const recorridos: Recorrido[] = [];
    const indiceRecorrido = new Map<string, number>();
    const pasos = new Map<string, Paso[]>();
    let maxSegundos = 0;

    for (const v of this.viajes) {
      // Un viaje que sale en stop_times pero no en trips (o al revés) no se puede mostrar.
      if (v.ruta < 0 || v.servicio < 0 || v.pasos.length < 6) continue;
      const orden: [number, number, number][] = [];
      for (let i = 0; i < v.pasos.length; i += 3) {
        orden.push([v.pasos[i], v.pasos[i + 1], v.pasos[i + 2]]);
      }
      orden.sort((a, b) => a[0] - b[0]);
      const salida = orden[0][2];
      maxSegundos = Math.max(maxSegundos, orden[orden.length - 1][2]);

      const rotulo = rotuloViaje(v.rotulo, this.nombresRuta[v.ruta]);
      const clave = [
        v.ruta,
        v.sentido,
        v.destino,
        rotulo,
        orden.map(([, parada, seg]) => `${parada}+${seg - salida}`).join(','),
      ].join('|');
      let r = indiceRecorrido.get(clave);
      if (r === undefined) {
        r =
          recorridos.push({
            linea: this.nombresRuta[v.ruta],
            destino: v.destino,
            rotulo,
            salidas: [],
            servicios: [],
          }) - 1;
        indiceRecorrido.set(clave, r);
        // La última parada no cuenta: ahí el autobús termina y nadie lo puede coger.
        for (const [, parada, seg] of orden.slice(0, -1)) {
          const codigo = this.paradas[parada];
          if (!codigo) continue;
          const lista = pasos.get(codigo) ?? [];
          lista.push({ recorrido: r, desfase: seg - salida });
          pasos.set(codigo, lista);
        }
      }
      recorridos[r].salidas.push(salida);
      recorridos[r].servicios.push(v.servicio);
    }

    // Lo leído en bruto ya no hace falta: que lo recoja el recolector de basura.
    this.viajes = [];
    this.indiceViaje.clear();
    return {
      version: this.version,
      recorridos,
      servicios: this.servicios,
      pasos,
      paradas: new Set(this.paradas.filter(Boolean)),
      maxSegundos,
    };
  }
}

export interface OpcionesSalidas {
  /** Hasta cuándo se miran salidas, desde ahora. */
  ventanaMs: number;
  maximo: number;
}

export const OPCIONES_SALIDAS: OpcionesSalidas = { ventanaMs: 2 * 3600 * 1000, maximo: 20 };

/**
 * Próximas salidas de una parada, ordenadas por hora. `undefined` si la parada no está en el GTFS,
 * para distinguir "no existe" de "ahora no sale nada" (o de "aquí solo terminan las líneas").
 */
export function proximasSalidas(
  horarios: Horarios,
  codigo: string,
  ahora: number,
  opciones: OpcionesSalidas = OPCIONES_SALIDAS,
): Salida[] | undefined {
  const pasos = horarios.pasos.get(codigo);
  if (!pasos) return horarios.paradas.has(codigo) ? [] : undefined;

  // Un viaje de anoche puede pasar ahora: en el GTFS, las 25:30 son la 01:30 del día siguiente.
  // Y si la ventana cruza la medianoche, cuentan también los viajes de mañana.
  const hoy = fechaMadrid(ahora);
  const diasAtras = Math.floor(horarios.maxSegundos / 86400);
  const fechas: string[] = [];
  for (let d = -diasAtras; d <= 1; d++) fechas.push(sumarDias(hoy, d));

  const hasta = ahora + opciones.ventanaMs;
  const vistas = new Set<string>();
  const salidas: Salida[] = [];
  for (const fecha of fechas) {
    const inicio = inicioDiaServicio(fecha);
    const activos = new Map<number, boolean>();
    for (const { recorrido, desfase } of pasos) {
      const r = horarios.recorridos[recorrido];
      for (let i = 0; i < r.salidas.length; i++) {
        const hora = inicio + (r.salidas[i] + desfase) * 1000;
        if (hora < ahora || hora > hasta) continue;
        const s = r.servicios[i];
        let activo = activos.get(s);
        if (activo === undefined) {
          activo = servicioActivo(horarios.servicios[s], fecha);
          activos.set(s, activo);
        }
        if (!activo) continue;
        // El GTFS repite a veces el mismo viaje en dos servicios que coinciden el mismo día, y a
        // veces con el rótulo escrito de otra forma: el rótulo no cuenta para distinguirlos.
        const clave = `${r.linea}|${r.destino}|${hora}`;
        if (vistas.has(clave)) continue;
        vistas.add(clave);
        salidas.push({ linea: r.linea, destino: r.destino, rotulo: r.rotulo, hora });
      }
    }
  }
  salidas.sort((a, b) => a.hora - b.hora || a.linea.localeCompare(b.linea));
  return salidas.slice(0, opciones.maximo);
}
