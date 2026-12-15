import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crearServicioCrtm, ServicioCrtm } from '../servicioCrtm';
import { GTFS_PRUEBA, horaMadrid } from './gtfsPrueba';
import { zipMinimo } from './zipMinimo';

let carpeta: string;
let servicio: ServicioCrtm | undefined;
const registro = { info: vi.fn(), error: vi.fn() };

beforeEach(async () => {
  carpeta = await mkdtemp(join(tmpdir(), 'crtm-servicio-'));
  registro.info.mockClear();
  registro.error.mockClear();
});

afterEach(async () => {
  servicio?.parar();
  await rm(carpeta, { recursive: true, force: true });
});

function descargaQueDevuelve(cuerpo: Buffer | string, estado = 200): typeof fetch {
  return vi.fn(async () => new Response(cuerpo, { status: estado })) as unknown as typeof fetch;
}

function crear(descargar: typeof fetch): ServicioCrtm {
  servicio = crearServicioCrtm({
    url: 'https://ejemplo.invalid/gtfs.zip',
    carpeta,
    horaRevision: 4,
    registro,
    descargar,
  });
  return servicio;
}

const OCHO_MENOS_CINCO = horaMadrid('2026-12-15', '07:55:00');

describe('crearServicioCrtm', () => {
  it('descarga el GTFS al arrancar y responde con su versión', async () => {
    const s = crear(descargaQueDevuelve(zipMinimo(GTFS_PRUEBA)));
    await vi.waitFor(() => expect(s.version()).toBe('20261205'));
    const r = s.salidas('00002', OCHO_MENOS_CINCO);
    expect(r?.datos).toBe('20261205');
    expect(r?.salidas).toHaveLength(2);
    expect(s.salidas('99999', OCHO_MENOS_CINCO)).toBeNull();
  });

  it('si la descarga falla, no hay horarios y lo anota, sin romperse', async () => {
    const s = crear(descargaQueDevuelve('no encontrado', 404));
    await vi.waitFor(() => expect(registro.error).toHaveBeenCalled());
    expect(s.version()).toBeNull();
    expect(s.salidas('00002', OCHO_MENOS_CINCO)).toBeUndefined();
  });

  it('si lo descargado no es un ZIP válido, tampoco se rompe', async () => {
    const s = crear(descargaQueDevuelve('<html>mantenimiento</html>'));
    await vi.waitFor(() => expect(registro.error).toHaveBeenCalled());
    expect(s.salidas('00002', OCHO_MENOS_CINCO)).toBeUndefined();
  });
});
