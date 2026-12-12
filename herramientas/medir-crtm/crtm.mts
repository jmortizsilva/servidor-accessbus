// Lectura del servicio de los widgets del CRTM (GetStopsTimes.php), que da los tiempos de paso
// de los interurbanos. No está documentado: los campos y sus rarezas salen de respuestas reales.

export const URL_TIEMPOS = 'https://www.crtm.es/widgets/api/GetStopsTimes.php';

/** Una llegada tal como la anuncia el CRTM, sin interpretar. */
export interface Llegada {
  /** Código interno de línea ("8__671___"); el público va en `nombre`. */
  linea: string;
  nombre: string;
  sentido: number;
  destino: string;
  /** Hora anunciada en ISO con desfase horario, tal cual la manda el CRTM. */
  hora: string;
  /** codIssue: identifica el viaje y, casi siempre, lleva dentro la hora de salida de cabecera. */
  viaje: string;
  vehiculo: string;
}

/** Una consulta a una parada. Sin `llegadas` si falló. */
export interface Muestra {
  /** Momento de la consulta, en milisegundos. */
  t: number;
  parada: string;
  /** Lo que tardó en responder. */
  ms: number;
  llegadas?: Llegada[];
  /** Por línea, si el sistema de seguimiento de la operadora está enviando datos (SAEStatus). */
  sae?: Record<string, boolean>;
  error?: string;
}

export function urlParada(parada: string): string {
  // type y stopTimesByIti no cambian la respuesta, pero sin ellos el servicio falla.
  return `${URL_TIEMPOS}?codStop=${encodeURIComponent(parada)}&type=1&orderBy=2&stopTimesByIti=3`;
}

/** El CRTM manda un objeto suelto en vez de una lista cuando solo hay un elemento. */
function comoLista(valor: unknown): unknown[] {
  if (valor == null) return [];
  return Array.isArray(valor) ? valor : [valor];
}

type Objeto = Record<string, unknown>;

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor : '';
}

export function leerRespuesta(json: unknown): Pick<Muestra, 'llegadas' | 'sae'> {
  const tiempos = (json as Objeto | null)?.stopTimes as Objeto | undefined;
  if (!tiempos) throw new Error('respuesta sin stopTimes');

  const llegadas = comoLista((tiempos.times as Objeto | undefined)?.Time).map((x): Llegada => {
    const l = x as Objeto;
    const linea = (l.line ?? {}) as Objeto;
    return {
      linea: texto(linea.codLine),
      nombre: texto(linea.shortDescription),
      sentido: Number(l.direction),
      destino: texto(l.destination),
      hora: texto(l.time),
      viaje: texto(l.codIssue),
      vehiculo: texto(l.codVehicle),
    };
  });

  const sae: Record<string, boolean> = {};
  for (const x of comoLista((tiempos.linesStatus as Objeto | undefined)?.LineStatus)) {
    const s = x as Objeto;
    const codigo = texto((s.line as Objeto | undefined)?.codLine);
    if (codigo) sae[codigo] = s.SAEStatus === true;
  }
  return { llegadas, sae };
}

/**
 * Hora de salida de cabecera que va dentro del codIssue, en segundos desde medianoche:
 * "8__671____2_22:45:00_1_-__23_8__671___" sale a las 22:45. Algunas líneas usan un codIssue
 * numérico sin hora; entonces, null.
 */
export function salidaDelViaje(viaje: string): number | null {
  const m = /_(\d{2}):(\d{2}):(\d{2})_/.exec(viaje);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/** Segundos desde medianoche de la hora local que lleva un ISO ("2026-12-12T23:08:15+01:00"). */
export function segundosDelDia(iso: string): number | null {
  const m = /T(\d{2}):(\d{2}):(\d{2})/.exec(iso);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}
