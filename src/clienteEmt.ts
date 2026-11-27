// Cliente de la API de la EMT (MobilityLabs) para AccessBus: inicia sesión con las credenciales
// del servidor, renueva el token cuando caduca y guarda las respuestas lo que diga `rutasEmt`.
//
// La red y el reloj se inyectan para probarlo sin la EMT y sin esperas.

import { claveConsulta, ConsultaEmt } from './rutasEmt';

export interface CredencialesEmt {
  clientId?: string;
  passKey?: string;
  email?: string;
  password?: string;
}

export interface OpcionesClienteEmt {
  credenciales: CredencialesEmt;
  pedir?: typeof fetch;
  ahora?: () => number;
  base?: string;
  timeoutMs?: number;
  /** Pausa entre reintentos de red; las pruebas la ponen a 0. */
  pausaMs?: number;
}

/** La EMT no respondió (red, tiempo agotado) o rechazó las credenciales del servidor. */
export class ErrorEmt extends Error {}

const BASE = 'https://openapi.emtmadrid.es';
const REINTENTOS = 3;
// Códigos con los que la EMT dice que el token ya no vale. Se vuelve a iniciar sesión una vez.
// El 90 NO va aquí aunque la app lo tratara así: es lo que responde a una parada que no existe
// (comprobado el 2026-11-27), y cada número mal tecleado abriría una sesión nueva.
const TOKEN_CADUCADO = new Set(['80', '81']);

interface Guardada {
  json: unknown;
  hasta: number;
}

export function crearClienteEmt(opciones: OpcionesClienteEmt) {
  const pedir = opciones.pedir ?? fetch;
  const ahora = opciones.ahora ?? (() => Date.now());
  const base = opciones.base ?? BASE;
  const timeoutMs = opciones.timeoutMs ?? 10_000;
  const pausaMs = opciones.pausaMs ?? 600;
  const { clientId, passKey, email, password } = opciones.credenciales;

  let token: string | undefined;
  let tokenHasta = 0;
  let sesionEnCurso: Promise<string> | undefined;
  const memoria = new Map<string, Guardada>();
  // Peticiones iguales que llegan a la vez esperan a la misma respuesta en vez de salir todas.
  const enCurso = new Map<string, Promise<unknown>>();

  // La API de la EMT falla a ratos (DNS, TLS cortado). Solo se reintentan los fallos de red: si
  // la EMT responde, se devuelve lo que diga.
  async function conReintentos(url: string, init: RequestInit): Promise<unknown> {
    let ultimo: unknown;
    for (let intento = 0; intento < REINTENTOS; intento++) {
      try {
        const res = await pedir(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
        return await res.json();
      } catch (error) {
        ultimo = error;
      }
      if (intento < REINTENTOS - 1 && pausaMs > 0) {
        await new Promise((r) => setTimeout(r, pausaMs * (intento + 1)));
      }
    }
    throw new ErrorEmt(`la EMT no responde: ${String((ultimo as Error)?.message ?? ultimo)}`);
  }

  async function iniciarSesion(): Promise<string> {
    // Primero el passKey de la app registrada; si el portal no la tiene habilitada (responde con
    // código 84), se cae a usuario y contraseña, como hacía la app.
    const intentos: Record<string, string>[] = [];
    if (clientId && passKey) intentos.push({ 'X-ClientId': clientId, passKey });
    if (email && password) intentos.push({ email, password });
    if (intentos.length === 0) {
      throw new ErrorEmt('faltan las credenciales de la EMT en el servidor');
    }
    let rechazo = '';
    for (const cabeceras of intentos) {
      const json = (await conReintentos(`${base}/v2/mobilitylabs/user/login/`, {
        headers: cabeceras,
      })) as { code?: unknown; data?: { accessToken?: unknown; tokenSecExpiration?: unknown }[] };
      const datos = json?.data?.[0];
      if (typeof datos?.accessToken === 'string' && datos.accessToken) {
        const segundos = Number(datos.tokenSecExpiration);
        const vida = Number.isFinite(segundos) ? segundos : 600;
        token = datos.accessToken;
        tokenHasta = ahora() + Math.max(60, vida - 30) * 1000;
        return token;
      }
      rechazo = String(json?.code ?? 'sin código');
    }
    throw new ErrorEmt(`la EMT rechaza las credenciales (código ${rechazo})`);
  }

  function tokenVigente(): Promise<string> {
    if (token && ahora() < tokenHasta) {
      return Promise.resolve(token);
    }
    // Varias peticiones con el token caducado abren una sola sesión, no una cada una.
    sesionEnCurso ??= iniciarSesion().finally(() => {
      sesionEnCurso = undefined;
    });
    return sesionEnCurso;
  }

  async function aLaEmt(consulta: ConsultaEmt): Promise<unknown> {
    const ejecutar = async () =>
      (await conReintentos(`${base}${consulta.ruta}`, {
        method: consulta.metodo,
        headers: {
          accessToken: await tokenVigente(),
          ...(consulta.cuerpo ? { 'Content-Type': 'application/json' } : {}),
        },
        body: consulta.cuerpo ? JSON.stringify(consulta.cuerpo) : undefined,
      })) as { code?: unknown };
    let json = await ejecutar();
    if (TOKEN_CADUCADO.has(String(json?.code ?? ''))) {
      token = undefined;
      json = await ejecutar();
    }
    return json;
  }

  async function consultar(consulta: ConsultaEmt): Promise<unknown> {
    const clave = claveConsulta(consulta);
    const guardada = memoria.get(clave);
    if (guardada && ahora() < guardada.hasta) {
      return guardada.json;
    }
    const pendiente = enCurso.get(clave);
    if (pendiente) {
      return pendiente;
    }
    const promesa = aLaEmt(consulta)
      .then((json) => {
        // Solo se guarda lo que la EMT da por bueno («00»): un error guardado seguiría
        // repartiéndose a todos hasta que caducara.
        if (consulta.guardarMs > 0 && String((json as { code?: unknown })?.code) === '00') {
          memoria.set(clave, { json, hasta: ahora() + consulta.guardarMs });
        }
        return json;
      })
      .finally(() => {
        enCurso.delete(clave);
      });
    enCurso.set(clave, promesa);
    return promesa;
  }

  /** Quita de la memoria lo caducado. Sin esto crecería con cada parada distinta que se mire. */
  function limpiar(): void {
    const t = ahora();
    for (const [clave, guardada] of memoria) {
      if (guardada.hasta <= t) memoria.delete(clave);
    }
  }

  return { consultar, limpiar, entradasEnMemoria: () => memoria.size };
}

export type ClienteEmt = ReturnType<typeof crearClienteEmt>;
