import { statSync } from 'node:fs';

// Que codigo esta corriendo de verdad. Existe por un problema concreto y repetido: un despliegue
// puede parecer bueno y no serlo.
//
// Ha pasado dos veces. El 2026-08-24, `podman-compose up` sin el `down` construyo la imagen, dijo
// "Successfully tagged" y fallo al crear el contenedor con una linea suelta en medio de la
// parrafada; el viejo siguio corriendo. El 2026-09-09, un `git pull` en la rama equivocada dejo las
// siete capas en "Using cache" porque el codigo no habia cambiado ni un byte.
//
// Las dos veces se cazo con una comprobacion inventada para la ocasion (un 404 que pasa a 401, un
// grep dentro del contenedor). Esto lo convierte en lo mismo siempre: pedir `/` y mirar la fecha.

export interface InfoVersion {
  /**
   * Commit del que salio la imagen, si se paso como argumento de construccion. Es opcional a
   * proposito: hacerlo obligatorio significaria que olvidarse de la variable rompe el despliegue,
   * y lo de abajo ya contesta la pregunta sin depender de que nadie se acuerde de nada.
   */
  commit: string | null;
  /**
   * Cuando se CONSTRUYO este codigo, sacado de la fecha del fichero que se esta ejecutando. No hace
   * falta pasar nada al construir: si la fecha es de hace diez minutos, el despliegue entro; si es
   * de la semana pasada, esta corriendo la imagen de antes por mucho que el build dijera que si.
   *
   * Ojo con lo que significa "no ha cambiado": si se despliega sin tocar el codigo, las capas se
   * reutilizan y la fecha se queda como estaba. Eso es correcto y es informacion, no un fallo.
   */
  construido: string | null;
  /** Cuando arranco este proceso. Distinguir esto de lo anterior separa "reinicio" de "codigo nuevo". */
  arranque: string;
}

const ARRANQUE = new Date().toISOString();

/**
 * @param fichero Fichero del que se mira la fecha. Por defecto, este mismo modulo ya compilado.
 */
export function infoVersion(fichero: string = __filename): InfoVersion {
  let construido: string | null = null;
  try {
    construido = statSync(fichero).mtime.toISOString();
  } catch {
    // Sin fecha se sigue contestando: esto es un dato de diagnostico, no puede tumbar la ruta de
    // salud que usan el balanceador y quien mira si el servidor esta vivo.
  }
  return {
    commit: process.env.COMMIT?.trim() || null,
    construido,
    arranque: ARRANQUE,
  };
}
