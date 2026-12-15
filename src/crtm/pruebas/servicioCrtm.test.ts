import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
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

// Nunca se consulta ArcGIS de verdad en las pruebas.
const MUNICIPIOS = async () =>
  new Map([
    ['00001', '28092'],
    ['00002', '28092'],
  ]);

function crear(
  descargar: typeof fetch,
  municipios: () => Promise<Map<string, string>> = MUNICIPIOS,
): ServicioCrtm {
  servicio = crearServicioCrtm({
    url: 'https://ejemplo.invalid/gtfs.zip',
    carpeta,
    horaRevision: 4,
    registro,
    descargar,
    municipios,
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

  it('genera el índice de la app con los municipios, comprimido y con su ETag', async () => {
    const s = crear(descargaQueDevuelve(zipMinimo(GTFS_PRUEBA)));
    await vi.waitFor(() => expect(s.indice()).toBeDefined());
    const indice = s.indice()!;
    expect(indice.version).toBe('20261205');
    expect(indice.etag).toMatch(/^"20261205-[0-9a-f]{12}"$/);
    const datos = JSON.parse(gunzipSync(indice.gzip).toString());
    expect(datos).toEqual(JSON.parse(indice.json.toString()));
    expect(datos.lineas.map((l: unknown[]) => l[0]).sort()).toEqual(['626', 'N303']);
    // La estación (location_type 1) no entra; la parada 00003 toma el municipio de la de al
    // lado... salvo que está a 5 km, así que se queda sin él.
    expect(datos.paradas.map((p: unknown[]) => p[0])).toEqual(['00001', '00002', '00003']);
    expect(datos.municipios).toEqual(['Móstoles']);
    expect(datos.paradas.map((p: number[]) => p[4])).toEqual([0, 0, -1]);
  });

  it('si los municipios fallan la primera vez, hay horarios pero no índice', async () => {
    const s = crear(descargaQueDevuelve(zipMinimo(GTFS_PRUEBA)), async () => {
      throw new Error('ArcGIS no responde');
    });
    await vi.waitFor(() => expect(registro.error).toHaveBeenCalled());
    expect(s.version()).toBe('20261205');
    expect(s.indice()).toBeUndefined();
  });
});
