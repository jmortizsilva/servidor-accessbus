# Medir el tiempo real de los interurbanos (CRTM)

Antes de añadir los interurbanos a AccessBus hay que saber si sus tiempos sirven. Esta carpeta lo mide.

El único sitio del que se pueden sacar es el servicio de los widgets de la web del Consorcio,
`GetStopsTimes.php`. No está documentado y no pide clave. El canal oficial, el que el CRTM le da a
Google Maps desde abril de 2026, no es público.

El problema es que **mezcla horas en vivo con el horario y no dice cuál es cuál**. Mirar si la hora
tiene segundos no sirve: el horario ya los tiene. Para una salida de las 22:45 anuncia las 23:08:15,
y para la de las 23:00, las 23:23:15. Las dos son horario: trayecto fijo de 23 min 15 s.

## La hipótesis que se mide

El horario es la salida de cabecera, que va dentro del `codIssue`, más un trayecto fijo por parada,
línea y sentido. Una hora que se aparta de ese trayecto viene del autobús de verdad.

El informe responde a cuatro preguntas:

- **¿La regla da falsos "en vivo"?** Es la cifra que decide. Cuenta los viajes que no se movieron
  nunca y que aun así la regla marcaría en vivo. Si sale cerca de 0, la app puede decir "llega en
  3 min" para unos viajes y "previsto a las 10:25" para otros.
- **¿Hay grupos con varios trayectos teóricos?** Pasa si el horario cambia el trayecto según la hora
  del día. Esos grupos son los que estropean la regla.
- **¿Cuánto antes de pasar empiezan a ir en vivo?**
- **¿Cuánto aciertan?** Se compara la hora anunciada a 2, 5, 10 y 15 minutos con el momento en que
  el viaje desaparece de la lista. Ese momento se sabe con un margen de un minuto.

Las consultas fallidas y las caídas también salen en el informe.

## Uso

Con Node 24, que ejecuta TypeScript sin compilar:

```bash
node herramientas/medir-crtm/grabar.mts datos/crtm     # graba hasta Ctrl+C
node herramientas/medir-crtm/analizar.mts datos/crtm   # informe de lo grabado
```

Hace una consulta por parada y minuto, una detrás de otra. `PARADAS=8_06516,8_17299` cambia las
paradas y `CADA_S=60` cambia el ritmo. Cada día va en su propio fichero, `crtm-AAAA-MM-DD.jsonl`.
Para analizar se puede copiar la carpeta mientras graba: la última línea, si está a medias, se salta.

## Grabar una semana en el VPS

Hay que grabar días laborables, que es cuando hay tráfico. Va en un contenedor aparte del servidor,
así que no lo toca. Se lanza con el código ya subido (`git push` desde el Mac):

```bash
ssh vps 'cd ~/apps/accessbus && git pull && mkdir -p ~/medir-crtm'
ssh vps 'podman run -d --name medir-crtm --restart=always -e TZ=Europe/Madrid \
  -v ~/apps/accessbus/herramientas/medir-crtm:/app:ro,Z -v ~/medir-crtm:/datos:Z \
  docker.io/library/node:24-alpine node /app/grabar.mts /datos'
ssh vps 'sleep 90; ls -l ~/medir-crtm; podman logs --tail 5 medir-crtm'
```

El informe, sin sacar los datos del VPS:

```bash
ssh vps 'podman run --rm -v ~/apps/accessbus/herramientas/medir-crtm:/app:ro,Z \
  -v ~/medir-crtm:/datos:ro,Z docker.io/library/node:24-alpine node /app/analizar.mts /datos'
```

Al terminar, `ssh vps 'podman rm -f medir-crtm'`. Graba unos 10 MB al día.
