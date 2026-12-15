// Un GTFS pequeño e inventado, con los casos que importan: una parada final, un viaje que pasa de
// medianoche, un viaje duplicado en dos servicios y un festivo que quita un día.

export const GTFS_PRUEBA: Record<string, string> = {
  'feed_info.txt':
    'feed_publisher_name,feed_version\nCRTM,20261205\nCRTM,20261205\n',
  'routes.txt':
    '\uFEFFroute_id,agency_id,route_short_name,route_long_name\n' +
    '8__626___,CRTM,626,"LAS ROZAS-MAJADAHONDA, VILLANUEVA"\n' +
    '8_N_303___,CRTM,N303,MADRID-ARGANDA\n',
  'stops.txt':
    'stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type\n' +
    'par_8_00001,00001,CABECERA,40.4,-3.8,0\n' +
    'par_8_00002,00002,INTERMEDIA,40.45,-3.8,0\n' +
    'par_8_00003,00003,FINAL,40.5,-3.8,0\n' +
    'est_8_1,,ESTACIÓN,40.5,-3.8,1\n',
  // L = laborables (lunes a viernes) y F, que funciona los mismos días: dos servicios que
  // coinciden, como pasa en el GTFS real.
  'calendar.txt':
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
    'L,1,1,1,1,1,0,0,20261201,20271231\n' +
    'F,1,1,1,1,1,0,0,20261201,20271231\n' +
    'N,1,1,1,1,1,1,1,20261201,20271231\n',
  'calendar_dates.txt': 'service_id,date,exception_type\nL,20261208,2\nF,20261208,2\n',
  'trips.txt':
    'route_id,service_id,trip_id,trip_headsign,trip_short_name,direction_id\n' +
    '8__626___,L,v1,FINAL,lv 626 VILLANUEVA DE LA CAÑADA,0\n' +
    '8__626___,F,v1bis,FINAL,626 VILLANUEVA DE LA CAÑADA,0\n' +
    '8__626___,L,v2,FINAL,626 VILLANUEVA DE LA CAÑADA,0\n' +
    '8_N_303___,N,v3,FINAL,N303 ARGANDA,0\n',
  // Las filas de v2 van desordenadas a propósito: el GTFS no obliga a ordenarlas.
  'stop_times.txt':
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
    'v1,08:00:00,08:00:00,par_8_00001,1\n' +
    'v1,08:10:00,08:10:00,par_8_00002,2\n' +
    'v1,08:30:00,08:30:00,par_8_00003,3\n' +
    'v1bis,08:00:00,08:00:00,par_8_00001,1\n' +
    'v1bis,08:10:00,08:10:00,par_8_00002,2\n' +
    'v1bis,08:30:00,08:30:00,par_8_00003,3\n' +
    'v2,09:10:00,09:10:00,par_8_00002,2\n' +
    'v2,09:00:00,09:00:00,par_8_00001,1\n' +
    'v2,09:30:00,09:30:00,par_8_00003,3\n' +
    'v3,24:50:00,24:50:00,par_8_00001,1\n' +
    'v3,25:05:00,25:05:00,par_8_00002,2\n' +
    'v3,25:20:00,25:20:00,par_8_00003,3\n',
  'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n',
};

/** Instante de una hora de Madrid en invierno (UTC+1). */
export function horaMadrid(fecha: string, hora: string): number {
  return Date.parse(`${fecha}T${hora}+01:00`);
}
