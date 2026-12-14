// Análisis de lo grabado por grabar.mts. La pregunta: ¿se puede saber qué tiempos del CRTM son
// en vivo y cuáles son el horario?
//
// El CRTM no lo marca. Hipótesis que se pone a prueba: el horario es la salida de cabecera (va en
// el codIssue) más un trayecto fijo por parada, línea y sentido; lo que se aparte de ese trayecto
// viene del autobús real. No sirve fijarse en si la hora tiene segundos: el trayecto teórico ya
// los tiene ("23:08:15" para una salida de las 22:45, y "23:23:15" para la de las 23:00).

import type { Muestra } from './crtm.mts';
import { salidaDelViaje, segundosDelDia } from './crtm.mts';

/** Cuánto tiene que moverse una hora anunciada para contar como cambio, en segundos. */
const UMBRAL_S = 30;
/** Fallos seguidos de todas las paradas que cuentan como caída del servicio. */
const APAGON_MIN = 10;
export const HORIZONTES_MIN = [2, 5, 10, 15];
/**
 * Un viaje que desaparece cuando aún anunciaba una hora lejana no ha pasado: ha salido de la
 * lista por otro motivo. Sin este filtro, la primera grabación daba errores de seis horas.
 */
const PASO_MAX_MIN = 10;
/** Para medir la cobertura, solo viajes vistos con tiempo de sobra para que se movieran. */
const SEGUIMIENTO_MIN = 10;

interface Observacion {
  t: number;
  /** Hora anunciada, en milisegundos. */
  hora: number;
  /** Segundos entre la salida de cabecera y la hora anunciada; null si el codIssue no la lleva. */
  trayecto: number | null;
}

export interface Viaje {
  parada: string;
  linea: string;
  nombre: string;
  sentido: number;
  viaje: string;
  obs: Observacion[];
  /** SAEStatus de la línea en la última consulta en que salió el viaje. */
  sae?: boolean;
  /** Primera consulta correcta, tras la última en que salió, en que ya no estaba. */
  desaparece?: number;
  /** Cuántas llegadas traía la lista en esa consulta: si va llena, pudo echarlo otro viaje. */
  largoAlDesaparecer?: number;
  /** Veces que faltó de la lista y luego volvió. */
  huecos: number;
}

function trayecto(hora: string, viaje: string): number | null {
  const salida = salidaDelViaje(viaje);
  const llegada = segundosDelDia(hora);
  if (salida == null || llegada == null) return null;
  return (llegada - salida + 86_400) % 86_400;
}

export function agruparViajes(muestras: Muestra[]): Viaje[] {
  const viajes = new Map<string, Viaje>();
  const anteriores = new Map<string, Set<string>>();
  for (const m of [...muestras].sort((a, b) => a.t - b.t)) {
    if (!m.llegadas) continue;
    const ahora = new Set<string>();
    for (const l of m.llegadas) {
      if (!l.viaje) continue;
      const clave = `${m.parada}|${l.linea}|${l.viaje}`;
      ahora.add(clave);
      let v = viajes.get(clave);
      if (!v) {
        v = { parada: m.parada, linea: l.linea, nombre: l.nombre, sentido: l.sentido, viaje: l.viaje, obs: [], huecos: 0 };
        viajes.set(clave, v);
      }
      if (v.desaparece != null) {
        v.huecos++;
        v.desaparece = v.largoAlDesaparecer = undefined;
      }
      v.obs.push({ t: m.t, hora: Date.parse(l.hora), trayecto: trayecto(l.hora, l.viaje) });
      v.sae = m.sae?.[l.linea];
    }
    for (const clave of anteriores.get(m.parada) ?? []) {
      const v = viajes.get(clave);
      if (v && !ahora.has(clave) && v.desaparece == null) {
        v.desaparece = m.t;
        v.largoAlDesaparecer = m.llegadas.length;
      }
    }
    anteriores.set(m.parada, ahora);
  }
  return [...viajes.values()];
}

function cambia(v: Viaje): boolean {
  const horas = v.obs.map((o) => o.hora);
  return Math.max(...horas) - Math.min(...horas) > UMBRAL_S * 1000;
}

function moda(valores: number[]): number | undefined {
  const cuentas = new Map<number, number>();
  for (const x of valores) cuentas.set(x, (cuentas.get(x) ?? 0) + 1);
  let mejor: number | undefined;
  for (const [x, n] of cuentas) if (mejor == null || n > cuentas.get(mejor)!) mejor = x;
  return mejor;
}

/**
 * El trayecto teórico de cada parada, línea y sentido: el más repetido en la primera vez que se
 * ve cada viaje, cuando aún falta mucho y casi todos son horario.
 */
export function trayectosHabituales(viajes: Viaje[]): Map<string, number> {
  const porGrupo = new Map<string, number[]>();
  for (const v of viajes) {
    const t = v.obs[0].trayecto;
    if (t == null) continue;
    const g = `${v.parada}|${v.linea}|${v.sentido}`;
    porGrupo.set(g, [...(porGrupo.get(g) ?? []), t]);
  }
  const habituales = new Map<string, number>();
  for (const [g, valores] of porGrupo) habituales.set(g, moda(valores)!);
  return habituales;
}

function percentil(valores: number[], p: number): number {
  if (!valores.length) return NaN;
  const orden = [...valores].sort((a, b) => a - b);
  return orden[Math.min(orden.length - 1, Math.floor((p / 100) * orden.length))];
}

export interface Informe {
  consultas: number;
  fallidas: number;
  msMediana: number;
  ms95: number;
  apagones: { desde: number; hasta: number }[];
  viajes: number;
  sinHoraDeSalida: number;
  /** Viajes cuya hora anunciada se movió: seguro que había datos en vivo. */
  cambian: number;
  cambianConSae: number;
  cambianSinSae: number;
  /** Viajes que no se movieron nunca: casi todos, horario puro. */
  quietos: number;
  /** De esos, los que la regla marcaría en vivo sin serlo. Es la cifra que decide. */
  quietosFueraDeHorario: number;
  /** Paradas, líneas y sentidos donde los viajes quietos tienen trayectos distintos. */
  gruposConVariosTrayectos: string[];
  /** Minutos antes de pasar en que cada viaje que cambió se apartó del horario por primera vez. */
  minutosEnVivo: number[];
  /**
   * Regla conservadora: en vivo solo desde que la hora se ha movido respecto a la primera vez que
   * se vio. No puede dar falsos "en vivo"; lo que se mide es con cuántos minutos de antelación avisa.
   */
  minutosDesdeQueSeMueve: number[];
  /** Viajes que se movieron y salieron de la lista sin haber pasado: no cuentan en la precisión. */
  desaparicionesSinPaso: number;
  /**
   * Cobertura: de los autobuses que pasaron y se siguieron al menos SEGUIMIENTO_MIN antes, cuántos
   * llevaban datos en vivo. Es cuántas veces la app podría decir "llega en" y no solo "previsto".
   */
  pasados: number;
  pasadosEnVivo: number;
  /** "671: 12 de 15", de menos a más cobertura. */
  coberturaPorLinea: string[];
  /** Viajes que faltaron de la lista en alguna consulta y luego volvieron. */
  conHuecos: number;
  /** Los que se movieron y se esfumaron: qué tienen en común. */
  esfumados: {
    porLinea: string[];
    porHora: string[];
    /** Minutos que aún anunciaban al desaparecer. */
    minutosRestantes: number[];
    /** Cuántos desaparecieron con la lista de la parada tan llena como nunca: los echó otro viaje. */
    conListaLlena: number;
  };
  /** Por horizonte en minutos: segundos entre el paso real y la hora anunciada (+ = llegó tarde). */
  errores: Record<number, number[]>;
}

export function analizar(muestras: Muestra[]): Informe {
  const ms = muestras.map((m) => m.ms);
  const fallidas = muestras.filter((m) => !m.llegadas);

  const apagones: Informe['apagones'] = [];
  let inicio: number | undefined;
  let ultimo: number | undefined;
  const cerrar = () => {
    if (inicio != null && ultimo != null && ultimo - inicio >= APAGON_MIN * 60_000) {
      apagones.push({ desde: inicio, hasta: ultimo });
    }
    inicio = undefined;
  };
  for (const m of [...muestras].sort((a, b) => a.t - b.t)) {
    if (m.llegadas) cerrar();
    else {
      inicio ??= m.t;
      ultimo = m.t;
    }
  }
  cerrar();

  const viajes = agruparViajes(muestras);
  const habituales = trayectosHabituales(viajes);
  const fueraDeHorario = (v: Viaje, o: Observacion) => {
    const h = habituales.get(`${v.parada}|${v.linea}|${v.sentido}`);
    return o.trayecto != null && h != null && Math.abs(o.trayecto - h) > UMBRAL_S;
  };

  const conHora = viajes.filter((v) => v.obs[0].trayecto != null);
  const moviles = viajes.filter(cambia);
  const quietos = conHora.filter((v) => !cambia(v));

  const trayectosQuietos = new Map<string, Set<number>>();
  for (const v of quietos) {
    const g = `${v.parada}|${v.nombre}|${v.sentido}`;
    trayectosQuietos.set(g, (trayectosQuietos.get(g) ?? new Set()).add(v.obs[0].trayecto!));
  }

  const minutosEnVivo: number[] = [];
  const minutosDesdeQueSeMueve: number[] = [];
  let desaparicionesSinPaso = 0;
  const errores: Record<number, number[]> = Object.fromEntries(HORIZONTES_MIN.map((h) => [h, []]));
  for (const v of moviles) {
    if (v.desaparece == null) continue;
    if (Math.abs(v.obs[v.obs.length - 1].hora - v.desaparece) > PASO_MAX_MIN * 60_000) {
      desaparicionesSinPaso++;
      continue;
    }
    const movida = v.obs.find((o) => Math.abs(o.hora - v.obs[0].hora) > UMBRAL_S * 1000);
    if (movida) minutosDesdeQueSeMueve.push((v.desaparece - movida.t) / 60_000);
    const primera = v.obs.find((o) => fueraDeHorario(v, o));
    if (primera) minutosEnVivo.push((v.desaparece - primera.t) / 60_000);
    for (const h of HORIZONTES_MIN) {
      // La consulta más cercana a h minutos antes de pasar, si cae a menos de un minuto.
      let cercana: Observacion | undefined;
      for (const o of v.obs) {
        const desvio = Math.abs(v.desaparece - o.t - h * 60_000);
        if (desvio <= 60_000 && (!cercana || desvio < Math.abs(v.desaparece - cercana.t - h * 60_000))) {
          cercana = o;
        }
      }
      if (cercana) errores[h].push((v.desaparece - cercana.hora) / 1000);
    }
  }

  const pasa = (v: Viaje) =>
    v.desaparece != null && Math.abs(v.obs[v.obs.length - 1].hora - v.desaparece) <= PASO_MAX_MIN * 60_000;
  const seguidos = viajes.filter((v) => pasa(v) && v.obs[0].t <= v.desaparece! - SEGUIMIENTO_MIN * 60_000);
  const porLinea = new Map<string, [number, number]>();
  for (const v of seguidos) {
    const [vivos, total] = porLinea.get(v.nombre) ?? [0, 0];
    porLinea.set(v.nombre, [vivos + (cambia(v) ? 1 : 0), total + 1]);
  }

  const largoMaximo = new Map<string, number>();
  for (const m of muestras) {
    if (m.llegadas) largoMaximo.set(m.parada, Math.max(largoMaximo.get(m.parada) ?? 0, m.llegadas.length));
  }
  const esfumados = moviles.filter((v) => v.desaparece != null && !pasa(v));
  const contar = (claves: string[]) => {
    const cuentas = new Map<string, number>();
    for (const c of claves) cuentas.set(c, (cuentas.get(c) ?? 0) + 1);
    return [...cuentas].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c}: ${n}`);
  };
  const horaLocal = (t: number) =>
    new Date(t).toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit' }) + ' h';

  return {
    consultas: muestras.length,
    fallidas: fallidas.length,
    msMediana: percentil(ms, 50),
    ms95: percentil(ms, 95),
    apagones,
    viajes: viajes.length,
    sinHoraDeSalida: viajes.length - conHora.length,
    cambian: moviles.length,
    cambianConSae: moviles.filter((v) => v.sae === true).length,
    cambianSinSae: moviles.filter((v) => v.sae === false).length,
    quietos: quietos.length,
    quietosFueraDeHorario: quietos.filter((v) => v.obs.some((o) => fueraDeHorario(v, o))).length,
    gruposConVariosTrayectos: [...trayectosQuietos]
      .filter(([, t]) => t.size > 1)
      .map(([g, t]) => `${g} (${t.size} trayectos)`),
    minutosEnVivo,
    minutosDesdeQueSeMueve,
    desaparicionesSinPaso,
    pasados: seguidos.length,
    pasadosEnVivo: seguidos.filter(cambia).length,
    coberturaPorLinea: [...porLinea]
      .sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1])
      .map(([l, [vivos, total]]) => `${l}: ${vivos} de ${total}`),
    conHuecos: viajes.filter((v) => v.huecos > 0).length,
    esfumados: {
      porLinea: contar(esfumados.map((v) => `${v.nombre} en ${v.parada}`)),
      porHora: contar(esfumados.map((v) => horaLocal(v.desaparece!))),
      minutosRestantes: esfumados.map((v) => (v.obs[v.obs.length - 1].hora - v.desaparece!) / 60_000),
      conListaLlena: esfumados.filter((v) => v.largoAlDesaparecer === largoMaximo.get(v.parada)).length,
    },
    errores,
  };
}

/** Sin datos, un guion en vez de NaN. */
const red = (x: number) => (Number.isNaN(x) ? '—' : String(Math.round(x)));
const pct = (n: number, total: number) => (total ? `${Math.round((100 * n) / total)} %` : '—');
const hora = (t: number) =>
  new Date(t).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short' });

export function formatearInforme(i: Informe): string {
  const lineas = [
    'CONSULTAS',
    `  ${i.consultas}, fallidas ${i.fallidas} (${pct(i.fallidas, i.consultas)})`,
    `  Respuesta: mediana ${i.msMediana} ms, percentil 95 ${i.ms95} ms`,
    `  Caídas de ${APAGON_MIN} minutos o más: ${i.apagones.length}`,
    ...i.apagones.map((a) => `    ${hora(a.desde)} – ${hora(a.hasta)}`),
    '',
    'VIAJES',
    `  ${i.viajes} vistos; sin hora de salida en el codIssue: ${i.sinHoraDeSalida}`,
    `  Su hora se movió (en vivo seguro): ${i.cambian}` +
      ` — con SAEStatus activo ${i.cambianConSae}, inactivo ${i.cambianSinSae}`,
    `  No se movió nunca: ${i.quietos}`,
    '',
    'REGLA "EN VIVO = TRAYECTO DISTINTO DEL HABITUAL"',
    `  Viajes quietos que marcaría en vivo sin serlo: ${i.quietosFueraDeHorario}` +
      ` (${pct(i.quietosFueraDeHorario, i.quietos)}). Cuanto más cerca de 0, más fiable.`,
    `  Grupos con varios trayectos teóricos: ${i.gruposConVariosTrayectos.length}`,
    ...i.gruposConVariosTrayectos.slice(0, 15).map((g) => `    ${g}`),
    `  Los viajes en vivo se apartan del horario unos ${red(percentil(i.minutosEnVivo, 50))}` +
      ` min antes de pasar (mediana de ${i.minutosEnVivo.length})`,
    '',
    'REGLA "EN VIVO = SU HORA YA SE HA MOVIDO" (no puede dar falsos en vivo)',
    `  Avisa unos ${red(percentil(i.minutosDesdeQueSeMueve, 50))} min antes de pasar` +
      ` (mediana de ${i.minutosDesdeQueSeMueve.length}); con 5 min o más, ` +
      `${pct(i.minutosDesdeQueSeMueve.filter((m) => m >= 5).length, i.minutosDesdeQueSeMueve.length)}`,
    '',
    `COBERTURA (autobuses que pasaron, seguidos ${SEGUIMIENTO_MIN} min o más)`,
    `  Con datos en vivo: ${i.pasadosEnVivo} de ${i.pasados} (${pct(i.pasadosEnVivo, i.pasados)}); el resto, solo horario`,
    `  Por línea: ${i.coberturaPorLinea.join(', ')}`,
    '',
    'VIAJES QUE SE ESFUMAN (se movieron y salieron de la lista sin pasar)',
    `  ${i.esfumados.minutosRestantes.length}; aún anunciaban unos ${red(percentil(i.esfumados.minutosRestantes, 50))} min`,
    `  Con la lista de la parada tan llena como nunca: ${i.esfumados.conListaLlena}`,
    `  Por línea y parada: ${i.esfumados.porLinea.slice(0, 10).join(', ')}`,
    `  Por hora: ${i.esfumados.porHora.slice(0, 10).join(', ')}`,
    `  Viajes (de todos) que faltaron un rato y volvieron: ${i.conHuecos}`,
    '',
    'PRECISIÓN DE LOS VIAJES EN VIVO (paso real menos hora anunciada; + = pasó más tarde)',
    '  El paso real se sabe con un margen de una consulta: el viaje desaparece de la lista.',
    `  Descartados porque salieron de la lista sin pasar: ${i.desaparicionesSinPaso}`,
    ...HORIZONTES_MIN.map((h) => {
      const e = i.errores[h];
      const abs = e.map(Math.abs);
      return `  A ${h} min: ${e.length} viajes, error típico ${red(percentil(abs, 50))} s, el 90 % por debajo de ${red(percentil(abs, 90))} s`;
    }),
  ];
  return lineas.join('\n');
}
