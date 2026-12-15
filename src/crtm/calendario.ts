// Qué días funciona cada servicio del GTFS (`calendar.txt` y `calendar_dates.txt`).

import { diaSemana } from './tiempo';

export interface Servicio {
  /** Días de la semana en que funciona: el bit 0 es el lunes y el 6, el domingo. */
  dias: number;
  /** Primera y última fecha de `calendar.txt` ("20261205"). Vacías si solo sale en las excepciones. */
  desde: string;
  hasta: string;
  /** Excepciones de `calendar_dates.txt`: días que se añaden (tipo 1) o se quitan (tipo 2). */
  altas: Set<string>;
  bajas: Set<string>;
}

export function servicioVacio(): Servicio {
  return { dias: 0, desde: '', hasta: '', altas: new Set(), bajas: new Set() };
}

export function servicioActivo(servicio: Servicio, fecha: string): boolean {
  if (servicio.bajas.has(fecha)) return false;
  if (servicio.altas.has(fecha)) return true;
  if (!servicio.desde || fecha < servicio.desde || fecha > servicio.hasta) return false;
  return (servicio.dias & (1 << diaSemana(fecha))) !== 0;
}
