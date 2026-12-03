// Las únicas llamadas a la API de la EMT que el servidor deja pasar, y cuánto se guarda cada
// respuesta. Lógica pura: ni red ni Fastify, para poder probarla tal cual.
//
// Es una lista cerrada a propósito. El servidor guarda las credenciales de la EMT, y si reenviara
// cualquier ruta, la clave de la app (que va dentro del móvil y cualquiera puede sacar) serviría
// para usar la cuenta entera: cambiar datos del portal, gastar el cupo en lo que fuera.

export type TipoConsulta =
  | 'cercanas'
  | 'parada'
  | 'llegadas'
  | 'lineas'
  | 'paradasLinea'
  | 'horarios'
  | 'incidencias'
  | 'calendario';

export interface ConsultaEmt {
  tipo: TipoConsulta;
  metodo: 'GET' | 'POST';
  /** Ruta tal cual se pide a la EMT, con la barra final que exige su API. */
  ruta: string;
  /** Solo en las llegadas: el cuerpo lo arma el servidor, no se reenvía el del móvil. */
  cuerpo?: Record<string, string>;
  /** Cuánto se puede servir de memoria. 0 = siempre a la EMT. */
  guardarMs: number;
}

const SEGUNDO = 1000;
const MINUTO = 60 * SEGUNDO;
const HORA = 60 * MINUTO;

// Identificadores de la EMT: paradas numéricas, líneas con letras («001», «N1», «SE»). Los ceros a
// la izquierda cuentan: «001» y «1» son líneas distintas, así que no se normaliza nada.
const ID = '[0-9A-Za-z]{1,8}';
const FECHA = '\\d{8}';
// El GPS del iPhone da 14 o 15 decimales («40.41677512345679»), y JavaScript los escribe
// todos al montar la ruta. Con un tope de 10, todas las paradas cercanas daban 404 en el
// iPhone (2026-12-03), aunque las pruebas con coordenadas cortas pasaban. 17 es lo más que
// escribe un número de JavaScript.
const NUMERO = '-?\\d{1,3}(?:\\.\\d{1,17})?';

interface Patron {
  tipo: TipoConsulta;
  metodo: 'GET' | 'POST';
  expresion: RegExp;
  guardarMs: number;
}

const PATRONES: Patron[] = [
  {
    // Las coordenadas cambian con cada paso: guardarlas no ahorra nada y sí retiene ubicaciones.
    tipo: 'cercanas',
    metodo: 'GET',
    expresion: new RegExp(`^/v2/transport/busemtmad/stops/arroundxy/${NUMERO}/${NUMERO}/\\d{1,4}/$`),
    guardarMs: 0,
  },
  {
    tipo: 'parada',
    metodo: 'GET',
    expresion: new RegExp(`^/v1/transport/busemtmad/stops/${ID}/detail/$`),
    guardarMs: 6 * HORA,
  },
  {
    // La EMT recalcula las estimaciones cada pocos segundos. Con 15 s, diez personas mirando la
    // misma parada gastan una petición en vez de diez, y nadie ve un dato más viejo que eso.
    tipo: 'llegadas',
    metodo: 'POST',
    expresion: new RegExp(`^/v2/transport/busemtmad/stops/${ID}/arrives/$`),
    guardarMs: 15 * SEGUNDO,
  },
  {
    tipo: 'lineas',
    metodo: 'GET',
    expresion: new RegExp(`^/v2/transport/busemtmad/lines/info/${FECHA}/$`),
    guardarMs: 24 * HORA,
  },
  {
    tipo: 'paradasLinea',
    metodo: 'GET',
    expresion: new RegExp(`^/v1/transport/busemtmad/lines/${ID}/stops/[12]/$`),
    guardarMs: 6 * HORA,
  },
  {
    tipo: 'horarios',
    metodo: 'GET',
    expresion: new RegExp(`^/v1/transport/busemtmad/lines/${ID}/info/${FECHA}/$`),
    guardarMs: 6 * HORA,
  },
  {
    tipo: 'incidencias',
    metodo: 'GET',
    expresion: new RegExp(`^/v1/transport/busemtmad/lines/incidents/${ID}/$`),
    guardarMs: 2 * MINUTO,
  },
  {
    tipo: 'calendario',
    metodo: 'GET',
    expresion: new RegExp(`^/v1/transport/busemtmad/calendar/${FECHA}/${FECHA}/$`),
    guardarMs: 6 * HORA,
  },
];

function siNo(valor: unknown): 'Y' | 'N' {
  return valor === 'Y' ? 'Y' : 'N';
}

/**
 * La consulta que corresponde a una petición del móvil, o `undefined` si no está permitida.
 *
 * `ruta` es lo que va después de `/apps/accessbus/emt`, sin la consulta (`?…`). Se compara ya
 * decodificada, para que `%2F` no sirva para colar otra ruta.
 */
export function consultaPermitida(
  metodo: string,
  ruta: string,
  cuerpoMovil?: unknown,
): ConsultaEmt | undefined {
  let decodificada: string;
  try {
    decodificada = decodeURIComponent(ruta);
  } catch {
    return undefined;
  }
  const patron = PATRONES.find((p) => p.metodo === metodo && p.expresion.test(decodificada));
  if (!patron) {
    return undefined;
  }
  const consulta: ConsultaEmt = {
    tipo: patron.tipo,
    metodo: patron.metodo,
    ruta: decodificada,
    guardarMs: patron.guardarMs,
  };
  if (patron.tipo === 'llegadas') {
    // Del cuerpo del móvil solo se leen los tres interruptores; lo demás lo pone el servidor.
    const c = (cuerpoMovil ?? {}) as Record<string, unknown>;
    consulta.cuerpo = {
      cultureInfo: 'ES',
      Text_StopRequired_YN: siNo(c.Text_StopRequired_YN),
      Text_EstimationsRequired_YN: 'Y',
      Text_IncidencesRequired_YN: siNo(c.Text_IncidencesRequired_YN),
    };
  }
  return consulta;
}

/** Clave de la memoria: misma ruta con distinto cuerpo son respuestas distintas. */
export function claveConsulta(consulta: ConsultaEmt): string {
  return consulta.cuerpo ? `${consulta.ruta} ${JSON.stringify(consulta.cuerpo)}` : consulta.ruta;
}
