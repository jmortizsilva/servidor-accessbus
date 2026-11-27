import { describe, expect, it } from 'vitest';
import { crearClienteEmt, ErrorEmt } from '../clienteEmt';
import { consultaPermitida } from '../rutasEmt';

interface Llamada {
  url: string;
  cabeceras: Record<string, string>;
  cuerpo?: string;
}

/**
 * Una EMT de mentira: responde según la ruta y apunta cada llamada. `respuestas` decide qué
 * devuelve cada consulta; el login va aparte.
 */
function emtFalsa(opciones: {
  login?: (cabeceras: Record<string, string>) => unknown;
  respuesta?: (url: string, cabeceras: Record<string, string>) => unknown;
}) {
  const llamadas: Llamada[] = [];
  let tokens = 0;
  const pedir = (async (url: string, init: RequestInit = {}) => {
    const cabeceras = (init.headers ?? {}) as Record<string, string>;
    llamadas.push({ url, cabeceras, cuerpo: init.body as string | undefined });
    const json = url.includes('/user/login/')
      ? (opciones.login?.(cabeceras) ?? {
          code: '01',
          data: [{ accessToken: `token-${++tokens}`, tokenSecExpiration: 86400 }],
        })
      : (opciones.respuesta?.(url, cabeceras) ?? { code: '00', data: [{ url }] });
    return { json: async () => json } as Response;
  }) as typeof fetch;
  return { pedir, llamadas, logins: () => llamadas.filter((l) => l.url.includes('/login/')) };
}

const PARADA = consultaPermitida('GET', '/v1/transport/busemtmad/stops/72/detail/')!;
const LLEGADAS = consultaPermitida('POST', '/v2/transport/busemtmad/stops/72/arrives/')!;
const CERCANAS = consultaPermitida('GET', '/v2/transport/busemtmad/stops/arroundxy/-3.7/40.4/300/')!;
const PASSKEY = { clientId: 'cliente', passKey: 'clave' };

describe('la sesión con la EMT', () => {
  it('inicia sesión una vez y reutiliza el token', async () => {
    const emt = emtFalsa({});
    const cliente = crearClienteEmt({ credenciales: PASSKEY, pedir: emt.pedir, base: '' });
    await cliente.consultar(PARADA);
    await cliente.consultar(CERCANAS);
    expect(emt.logins()).toHaveLength(1);
    expect(emt.llamadas[1].cabeceras.accessToken).toBe('token-1');
  });

  it('varias peticiones a la vez con el token caducado abren una sola sesión', async () => {
    const emt = emtFalsa({});
    const cliente = crearClienteEmt({ credenciales: PASSKEY, pedir: emt.pedir, base: '' });
    await Promise.all([
      cliente.consultar(CERCANAS),
      cliente.consultar(PARADA),
      cliente.consultar(LLEGADAS),
    ]);
    expect(emt.logins()).toHaveLength(1);
  });

  it('renueva el token cuando caduca, según el reloj', async () => {
    let t = 0;
    const emt = emtFalsa({
      login: () => ({ code: '01', data: [{ accessToken: 'token', tokenSecExpiration: 600 }] }),
    });
    const cliente = crearClienteEmt({
      credenciales: PASSKEY,
      pedir: emt.pedir,
      base: '',
      ahora: () => t,
    });
    await cliente.consultar(CERCANAS);
    t = 560_000; // 600 s menos el margen de 30: aún vale
    await cliente.consultar(CERCANAS);
    expect(emt.logins()).toHaveLength(1);
    t = 580_000;
    await cliente.consultar(CERCANAS);
    expect(emt.logins()).toHaveLength(2);
  });

  it('si la EMT dice que el token no vale (80), inicia sesión y repite una vez', async () => {
    let primera = true;
    const emt = emtFalsa({
      respuesta: () => {
        if (primera) {
          primera = false;
          return { code: '80', description: 'Error, token not found in cache' };
        }
        return { code: '00', data: [] };
      },
    });
    const cliente = crearClienteEmt({ credenciales: PASSKEY, pedir: emt.pedir, base: '' });
    expect(await cliente.consultar(PARADA)).toEqual({ code: '00', data: [] });
    expect(emt.logins()).toHaveLength(2);
  });

  it('una parada que no existe (90) no abre otra sesión', async () => {
    const emt = emtFalsa({ respuesta: () => ({ code: '90' }) });
    const cliente = crearClienteEmt({ credenciales: PASSKEY, pedir: emt.pedir, base: '' });
    expect(await cliente.consultar(PARADA)).toEqual({ code: '90' });
    expect(emt.logins()).toHaveLength(1);
  });

  it('si el passKey no está habilitado (84), cae a usuario y contraseña', async () => {
    const emt = emtFalsa({
      login: (c) =>
        c.passKey
          ? { code: '84' }
          : { code: '01', data: [{ accessToken: 'del-usuario', tokenSecExpiration: 600 }] },
    });
    const cliente = crearClienteEmt({
      credenciales: { ...PASSKEY, email: 'a@b.c', password: 'x' },
      pedir: emt.pedir,
      base: '',
    });
    await cliente.consultar(PARADA);
    expect(emt.llamadas.at(-1)?.cabeceras.accessToken).toBe('del-usuario');
  });

  it('sin credenciales, falla diciéndolo', async () => {
    const cliente = crearClienteEmt({ credenciales: {}, pedir: emtFalsa({}).pedir, base: '' });
    await expect(cliente.consultar(PARADA)).rejects.toThrow(/faltan las credenciales/);
  });

  it('credenciales rechazadas: falla con el código de la EMT', async () => {
    const emt = emtFalsa({ login: () => ({ code: '89' }) });
    const cliente = crearClienteEmt({ credenciales: PASSKEY, pedir: emt.pedir, base: '' });
    await expect(cliente.consultar(PARADA)).rejects.toThrow(/código 89/);
  });

  it('reintenta los fallos de red y, si siguen, lanza ErrorEmt', async () => {
    let intentos = 0;
    const pedir = (async () => {
      intentos++;
      throw new Error('getaddrinfo EAI_AGAIN');
    }) as typeof fetch;
    const cliente = crearClienteEmt({ credenciales: PASSKEY, pedir, base: '', pausaMs: 0 });
    await expect(cliente.consultar(PARADA)).rejects.toBeInstanceOf(ErrorEmt);
    expect(intentos).toBe(3);
  });
});

describe('la memoria de respuestas', () => {
  it('sirve de memoria mientras dura y vuelve a la EMT después', async () => {
    let t = 0;
    const emt = emtFalsa({});
    const cliente = crearClienteEmt({
      credenciales: PASSKEY,
      pedir: emt.pedir,
      base: '',
      ahora: () => t,
    });
    const aLaEmt = () => emt.llamadas.filter((l) => l.url.includes('/arrives/')).length;
    await cliente.consultar(LLEGADAS);
    t = 14_000;
    await cliente.consultar(LLEGADAS);
    expect(aLaEmt()).toBe(1);
    t = 15_000;
    await cliente.consultar(LLEGADAS);
    expect(aLaEmt()).toBe(2);
  });

  it('peticiones iguales a la vez salen una sola vez a la EMT', async () => {
    const emt = emtFalsa({});
    const cliente = crearClienteEmt({ credenciales: PASSKEY, pedir: emt.pedir, base: '' });
    await Promise.all([1, 2, 3, 4].map(() => cliente.consultar(LLEGADAS)));
    expect(emt.llamadas.filter((l) => l.url.includes('/arrives/'))).toHaveLength(1);
  });

  it('no guarda los errores de la EMT', async () => {
    const emt = emtFalsa({ respuesta: () => ({ code: '90' }) });
    const cliente = crearClienteEmt({ credenciales: PASSKEY, pedir: emt.pedir, base: '' });
    await cliente.consultar(PARADA);
    await cliente.consultar(PARADA);
    expect(emt.llamadas.filter((l) => l.url.includes('/detail/'))).toHaveLength(2);
  });

  it('las paradas cercanas no se guardan nunca', async () => {
    const emt = emtFalsa({});
    const cliente = crearClienteEmt({ credenciales: PASSKEY, pedir: emt.pedir, base: '' });
    await cliente.consultar(CERCANAS);
    await cliente.consultar(CERCANAS);
    expect(cliente.entradasEnMemoria()).toBe(0);
    expect(emt.llamadas.filter((l) => l.url.includes('/arroundxy/'))).toHaveLength(2);
  });

  it('limpiar quita lo caducado', async () => {
    let t = 0;
    const emt = emtFalsa({});
    const cliente = crearClienteEmt({
      credenciales: PASSKEY,
      pedir: emt.pedir,
      base: '',
      ahora: () => t,
    });
    await cliente.consultar(LLEGADAS);
    await cliente.consultar(PARADA);
    t = 60_000;
    cliente.limpiar();
    expect(cliente.entradasEnMemoria()).toBe(1); // queda la parada, que dura horas
  });

  it('manda a la EMT el cuerpo que armó el servidor', async () => {
    const emt = emtFalsa({});
    const cliente = crearClienteEmt({ credenciales: PASSKEY, pedir: emt.pedir, base: '' });
    await cliente.consultar(LLEGADAS);
    const llamada = emt.llamadas.find((l) => l.url.includes('/arrives/'))!;
    expect(JSON.parse(llamada.cuerpo!)).toEqual(LLEGADAS.cuerpo);
    expect(llamada.cabeceras['Content-Type']).toBe('application/json');
  });
});
