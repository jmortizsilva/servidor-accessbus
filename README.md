# Servidor de AccessBus

Intermediario entre la app AccessBus y la API de la EMT de Madrid (MobilityLabs), y horarios de los
autobuses interurbanos a partir de los datos abiertos del Consorcio de Transportes (CRTM).

AccessBus consultaba la EMT directamente, con las credenciales dentro de la app. Iban en texto
plano en el paquete de JavaScript (comprobado el 2026-11-27 con `expo export`): cualquiera con la
app podía usar la cuenta y gastar su cupo diario. Ahora la app pregunta aquí, y este servidor
pregunta a la EMT con sus credenciales, que solo están en el `.env` del VPS.

**Aquí no hay secretos.** Los valores reales están en `~/compose/accessbus/.env` del VPS y, la
clave de la app, en el `.env` de AccessBus del Mac. Git ignora los dos.

## Qué hace

- **`GET /`**: salud y qué código corre (`construido`, `arranque`, `commit`).
- **`GET|POST /emt/<ruta de la EMT>`**, con la cabecera `X-App-Key`. La ruta es la de la EMT tal
  cual (`/emt/v2/transport/busemtmad/stops/72/arrives/`) y la respuesta es la de la EMT sin tocar,
  así que la app la lee igual que cuando iba directa.
- **Solo ocho consultas**: las que usa la app (`src/rutasEmt.ts`). El resto da 404. La clave de la
  app va dentro del móvil y cualquiera puede sacarla: no debe abrir la cuenta entera.
- **Las llegadas**: el cuerpo lo arma el servidor; del móvil solo se leen dos interruptores.
- **Memoria**: llegadas 15 s, incidencias 2 min, el resto horas; las paradas cercanas no se
  guardan. Peticiones iguales a la vez salen una sola vez a la EMT. Solo se guarda lo que la EMT da
  por bueno (`code: "00"`).
- **Registro**: la ruta de la EMT lleva coordenadas y número de parada dentro, así que solo se
  anota el tipo (`/emt/llegadas`, `/emt/cercanas`…).
- **Token**: se renueva con los códigos 80 y 81. El 90 no: es lo que la EMT responde a una parada
  que no existe (comprobado contra la API real).
- **Respuestas de error**: 401 sin clave o con otra; 404 consulta no permitida; 502 la EMT no
  responde; 503 el servidor no tiene `APP_KEY_ACCESSBUS`.

Por qué es un servicio aparte y no una parte de `servidor-notificaciones`: compartir proceso y
contenedor con EasyWeather hacía que cada despliegue de una app parara la otra, que un fallo de
una pudiera tumbar la otra y que las dos gastaran el mismo límite de peticiones por IP.

## Interurbanos: horarios e índice

- **`GET /crtm/paradas/<código>/salidas`**, con la cabecera `X-App-Key`. El código es el del
  Consorcio tal cual: casi siempre cinco cifras (`06516`), pero algunas paradas de Madrid
  capital tienen menos (`1069`). Devuelve `{ datos, salidas: [{ linea, destino,
  rotulo, hora }] }`: las salidas de las dos horas siguientes, como mucho 20. `hora` va en
  milisegundos, `destino` es la parada final y `rotulo`, lo que pone el autobús
  ("MADRID (Moncloa) por Urb. Montellano"). `datos` es la versión del GTFS.
- **Son horas del horario, no en vivo.** El Consorcio no publica tiempo real que se pueda
  usar: su servicio de los widgets mezcla horas en vivo y de horario sin decir cuál es cuál
  (medido en `herramientas/medir-crtm/`).
- **De dónde salen**: el GTFS de interurbanos de los datos abiertos del Consorcio
  (`google_transit_M89.zip`, unos 74 MB). Se descarga al arrancar y cada día a las 4:00, a una
  carpeta temporal, y solo se vuelve a leer si ha cambiado. Si la descarga falla, se sigue con el
  anterior; si no hay ninguno cargado, la ruta responde 503 y `/` dice `"crtm": null`.
- **Memoria**: los 1,4 millones de pasos por parada se guardan agrupados en unos 4.600
  recorridos. Leerlo cuesta unos segundos y en reposo ocupa unos 25 MB; durante la lectura el
  proceso llega a unos 300 MB.
- **Respuestas de error**: 400 si el código no son de una a cinco cifras; 404 si la parada no está en el
  GTFS (una parada que solo es final de línea da una lista vacía, no 404); 503 sin horarios.
- **Registro**: se anota `/crtm/salidas`, sin la parada, y `/crtm/indice`.
- **`GET /crtm/indice`**, con la cabecera `X-App-Key`: las líneas, recorridos y paradas que la
  app guarda para buscar sin conexión. Sale del mismo GTFS, en la misma lectura, cada vez que
  cambia; el municipio de cada parada se consulta a la capa ArcGIS del Consorcio (`M8_Red`) y su
  nombre está en `src/crtm/municipiosIne.json`. El formato lo lee tal cual
  `src/data/interurbanos.ts` de AccessBus.
  - Lleva `ETag`: si la app manda el que tiene en `If-None-Match`, responde 304 sin datos.
  - Se manda comprimido con gzip (unos 180 KB, 627 KB sin comprimir); se comprime una vez al
    generarlo.
  - Si ArcGIS falla, se usan los municipios de la vez anterior; si no los hay, sigue el índice
    anterior y se reintenta cada hora. Sin ninguno, 503.
  - Si en el registro sale «municipios que faltan en municipiosIne.json», hay que añadirlos
    desde el diccionario de municipios del INE.
- **Licencia del Consorcio** (crtm.es/licencia-de-uso): la app tiene que mostrar «Powered by
  CRTM» con enlace a www.crtm.es y mantener los datos al día.
- Variables opcionales: `CRTM_GTFS_URL` (otra dirección del GTFS) y `CRTM_CARPETA` (dónde se
  descarga).

## Desarrollo

```bash
npm install
npm run verificar        # tipos, lint y pruebas
```

Para probarlo contra la EMT de verdad, con las credenciales del `.env` de AccessBus:

```bash
npm run build
PORT=8798 APP_KEY_ACCESSBUS=prueba EMT_CLIENT_ID=… EMT_PASSKEY=… node dist/index.js
curl -H "x-app-key: prueba" http://localhost:8798/emt/v1/transport/busemtmad/stops/72/detail/
```

## Despliegue en el VPS

Igual que Guárdalo e Inventario: Podman sin root y `podman-compose`, nunca `docker`.

| Qué | Dónde |
|---|---|
| Código (clon de este repositorio) | `~/apps/accessbus` |
| Despliegue (`docker-compose.yml` y `.env`) | `~/compose/accessbus` |
| Puerto | **8094** (notificaciones 8091, Guárdalo 8092, Inventario 8093) |
| Dirección pública | `accessbus.jmortiz.es`, por el Caddy que lleva Agus |

No hay volumen ni base de datos. Lo único que escribe es el GTFS del Consorcio, en la carpeta
temporal del contenedor, y se vuelve a descargar tras cada reinicio.

### Montarlo la primera vez

Las órdenes son para la **Terminal del Mac**; las que empiezan por `ssh vps` se ejecutan en el
VPS. Ninguna enseña en pantalla una clave ni una credencial.

1. **Clonar el código**:

   ```bash
   ssh vps 'git clone https://github.com/jmortizsilva/servidor-accessbus ~/apps/accessbus && git -C ~/apps/accessbus log --oneline -1'
   ```

2. **La carpeta de despliegue y su `docker-compose.yml`** (es el `docker-compose.vps.yml` de este
   repositorio):

   ```bash
   ssh vps 'mkdir -p ~/compose/accessbus && cp ~/apps/accessbus/docker-compose.vps.yml ~/compose/accessbus/docker-compose.yml'
   ```

3. **El `.env`**, con la clave de la app y el passKey, sacados del `.env` de AccessBus del Mac:

   ```bash
   cd ~/Desarrollo/desarrollo-ios-rn/AccessBus
   { grep '^EXPO_PUBLIC_ACCESSBUS_KEY=' .env | sed 's/^EXPO_PUBLIC_ACCESSBUS_KEY=/APP_KEY_ACCESSBUS=/'
     grep -E '^EXPO_PUBLIC_EMT_(CLIENT_ID|PASSKEY)=' .env | sed 's/^EXPO_PUBLIC_//'
   } | ssh vps 'umask 077 && cat > ~/compose/accessbus/.env'
   ssh vps 'grep -cE "^(APP_KEY_ACCESSBUS|EMT_CLIENT_ID|EMT_PASSKEY)=." ~/compose/accessbus/.env; ls -l ~/compose/accessbus/.env | cut -c1-10'
   ```

   Tiene que salir `3` y `-rw-------`.

4. **Levantarlo**:

   ```bash
   ssh vps 'cd ~/compose/accessbus && podman-compose up -d --build'
   ssh vps 'podman ps --format "{{.Names}} {{.Status}}" | grep accessbus'
   ```

5. **Comprobarlo dentro del VPS**, antes de que exista la dirección pública:

   ```bash
   ssh vps 'curl -s localhost:8094/; echo; curl -s -o /dev/null -w "%{http_code}\n" localhost:8094/emt/v1/transport/busemtmad/stops/72/detail/'
   ```

   Lo primero, `{"ok":true,"servicio":"accessbus",…}`; lo segundo, `401`.

6. **La dirección pública**: el registro DNS `accessbus.jmortiz.es` hacia el VPS, como
   `inventario.jmortiz.es`, y pedirle a Agus que lo dé de alta en Caddy con proxy al 8094. Después:

   ```bash
   cd ~/Desarrollo/desarrollo-ios-rn/AccessBus
   curl -s -H "x-app-key: $(grep '^EXPO_PUBLIC_ACCESSBUS_KEY=' .env | cut -d= -f2)" https://accessbus.jmortiz.es/emt/v1/transport/busemtmad/stops/72/detail/ | head -c 40; echo
   ```

   Tiene que empezar por `{"code":"00"`. Si sale `el servicio de la EMT no responde`, el motivo
   está en `ssh vps 'podman logs --tail 30 accessbus'`.

### Actualizar

Primero `git push` desde el Mac. Después:

```bash
ssh vps 'cd ~/apps/accessbus && git pull && git log --oneline -1'
ssh vps 'cd ~/compose/accessbus && podman-compose down && podman-compose up -d --build'
```

Las trampas, las mismas que en `servidor-notificaciones`:

- **Sin el `down`, el despliegue no entra y lo parece**: el build dice `Successfully tagged` y el
  contenedor viejo sigue corriendo. Se comprueba con `/`: `construido` tiene que ser de ahora.
- **`podman-compose`, con guion.** `podman compose` delega en el Docker del sistema.
- **Si sale `WARN … variable is not set`, para**: no se ha leído el `.env`.
- **No ejecutes `podman-compose config`**: escribe las claves en pantalla.

### Cambiar las credenciales de la EMT

Se cambian en el portal de MobilityLabs y después solo en `~/compose/accessbus/.env`, seguido de
`down` y `up -d`. La app no se toca.
