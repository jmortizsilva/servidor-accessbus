// Fechas y horas en Madrid, sin depender de la zona horaria de la máquina.
//
// El contenedor lleva TZ=Europe/Madrid, pero las pruebas y el Mac no tienen por qué: todo se
// calcula con Intl y la zona explícita.

const ZONA = 'Europe/Madrid';

const formato = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONA,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

interface PartesFecha {
  anio: number;
  mes: number;
  dia: number;
  hora: number;
  minuto: number;
  segundo: number;
}

function partes(instante: number): PartesFecha {
  const p: Record<string, number> = {};
  for (const { type, value } of formato.formatToParts(new Date(instante))) {
    if (type !== 'literal') p[type] = Number(value);
  }
  return {
    anio: p.year,
    mes: p.month,
    dia: p.day,
    hora: p.hour,
    minuto: p.minute,
    segundo: p.second,
  };
}

/** Diferencia en milisegundos entre la hora de Madrid y la UTC en ese instante. */
function desfaseMadrid(instante: number): number {
  const p = partes(instante);
  const comoUtc = Date.UTC(p.anio, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
  return comoUtc - Math.floor(instante / 1000) * 1000;
}

function dosCifras(n: number): string {
  return String(n).padStart(2, '0');
}

/** Fecha de Madrid en ese instante, como la escribe el GTFS: "20261215". */
export function fechaMadrid(instante: number): string {
  const p = partes(instante);
  return `${p.anio}${dosCifras(p.mes)}${dosCifras(p.dia)}`;
}

function leerFecha(fecha: string): [number, number, number] {
  return [Number(fecha.slice(0, 4)), Number(fecha.slice(4, 6)), Number(fecha.slice(6, 8))];
}

/** La fecha `dias` días antes o después ("20261231" + 1 = "20270101"). */
export function sumarDias(fecha: string, dias: number): string {
  const [a, m, d] = leerFecha(fecha);
  const x = new Date(Date.UTC(a, m - 1, d + dias));
  return `${x.getUTCFullYear()}${dosCifras(x.getUTCMonth() + 1)}${dosCifras(x.getUTCDate())}`;
}

/** Día de la semana de una fecha del GTFS, con el lunes como 0 y el domingo como 6. */
export function diaSemana(fecha: string): number {
  const [a, m, d] = leerFecha(fecha);
  return (new Date(Date.UTC(a, m - 1, d)).getUTCDay() + 6) % 7;
}

/**
 * Instante desde el que cuentan las horas del GTFS para un día de servicio.
 *
 * El estándar no lo pone en la medianoche, sino en "las 12:00 menos 12 horas". Los días de cambio
 * de hora no es lo mismo: las 08:00 del horario son las 08:00 del reloj aunque esa noche se haya
 * adelantado o atrasado una hora. Las 12:00 nunca caen en un cambio de hora, que en España es de
 * madrugada.
 */
export function inicioDiaServicio(fecha: string): number {
  const [a, m, d] = leerFecha(fecha);
  const medioDiaUtc = Date.UTC(a, m - 1, d, 12);
  const medioDia = medioDiaUtc - desfaseMadrid(medioDiaUtc);
  return medioDia - 12 * 3600 * 1000;
}

/** Milisegundos desde `ahora` hasta la próxima vez que en Madrid sean las `hora`:00. */
export function msHastaHora(ahora: number, hora: number): number {
  const hoy = fechaMadrid(ahora);
  for (const fecha of [hoy, sumarDias(hoy, 1), sumarDias(hoy, 2)]) {
    const [a, m, d] = leerFecha(fecha);
    const objetivoUtc = Date.UTC(a, m - 1, d, hora);
    const objetivo = objetivoUtc - desfaseMadrid(objetivoUtc);
    if (objetivo > ahora) return objetivo - ahora;
  }
  return 24 * 3600 * 1000;
}

/** "07:05:30" del GTFS en segundos. Las horas pueden pasar de 24 en los viajes de madrugada. */
export function segundosGtfs(hora: string): number {
  const [h, m, s] = hora.trim().split(':').map(Number);
  return h * 3600 + m * 60 + (s || 0);
}
