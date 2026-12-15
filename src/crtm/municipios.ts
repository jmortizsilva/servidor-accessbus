// El municipio de cada parada. El GTFS no lo trae, y sin él no se distinguen las mil
// "Av. Constitución". Sale de la capa de paradas del portal ArcGIS del Consorcio (M8_Red), que da
// el código del INE; el nombre, de la tabla del INE guardada en municipiosIne.json.

import { nombreMunicipio } from './indice';
import municipiosIne from './municipiosIne.json';

const URL_PARADAS =
  'https://services5.arcgis.com/UxADft6QPcvFyDU1/arcgis/rest/services/M8_Red/FeatureServer/0/query';
const POR_PAGINA = 2000;

const TABLA = municipiosIne as Record<string, string>;

/** Código del INE ("28080") de cada parada, por su código del Consorcio. */
export async function consultarMunicipios(pedir: typeof fetch = fetch): Promise<Map<string, string>> {
  const porParada = new Map<string, string>();
  for (let desde = 0; ; desde += POR_PAGINA) {
    const consulta = new URLSearchParams({
      where: '1=1',
      outFields: 'CODIGOESTACION,CODIGOPROVINCIA,CODIGOMUNICIPIO',
      returnGeometry: 'false',
      orderByFields: 'OBJECTID',
      resultOffset: String(desde),
      resultRecordCount: String(POR_PAGINA),
      f: 'json',
    });
    const res = await pedir(`${URL_PARADAS}?${consulta}`, { signal: AbortSignal.timeout(60_000) });
    const json = (await res.json()) as {
      features?: { attributes: Record<string, string> }[];
    };
    // ArcGIS responde 200 con un objeto `error` cuando falla: hay que mirar el contenido.
    if (!res.ok || !Array.isArray(json.features)) {
      throw new Error(`la capa de paradas del Consorcio falló: ${JSON.stringify(json).slice(0, 200)}`);
    }
    for (const { attributes: a } of json.features) {
      porParada.set(a.CODIGOESTACION, `${a.CODIGOPROVINCIA}${a.CODIGOMUNICIPIO}`);
    }
    if (json.features.length < POR_PAGINA) break;
  }
  if (porParada.size === 0) throw new Error('la capa de paradas del Consorcio vino vacía');
  return porParada;
}

/** Nombre del municipio de una parada, o `undefined` si no se sabe o no está en la tabla. */
export function municipioDe(codigosIne: Map<string, string>, codigo: string): string | undefined {
  const ine = codigosIne.get(codigo);
  const nombre = ine ? TABLA[ine] : undefined;
  return nombre ? nombreMunicipio(nombre) : undefined;
}

/** Los códigos del INE que no están en la tabla, para anotarlos y añadirlos. */
export function municipiosSinNombre(codigosIne: Map<string, string>): string[] {
  return [...new Set(codigosIne.values())].filter((ine) => !TABLA[ine]);
}
