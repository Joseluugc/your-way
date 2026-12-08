import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { RetoRepository } from '../database/RetoRepository';
import { StampRepository } from '../database/StampRepository';
import { anunciarLogrosConseguidos } from '../domain/gamification/logrosConseguidos';
import { anunciarRecompensas, recompensasDeSello } from '../domain/gamification/recompensas';
import type { EventAchievement } from '../domain/gamification/logrosEvento';
import { anunciarSelloConseguido, type StampedStand } from '../domain/gamification/stamp';
import { textoAgotado, textoLogrosConseguidos } from '../domain/nfc/stampScan';
import { corregirMinijuego } from '../domain/retos/correccion';
import { estadoRetosDelAsistente, intentosRestantesDeTipo } from '../domain/retos/intentos';
import {
  cuestionarioTerminado,
  iniciarPartidaCuestionario,
  responder as responderPregunta,
  resultadoCuestionario,
  siguiente as siguientePregunta,
  type PartidaCuestionario,
} from '../domain/retos/partidaCuestionario';
import type { ResultadoIntento, RetoStand, TipoReto } from '../domain/retos/reto';
import { playHaptic } from '../lib/haptics';
import { systemClock } from '../lib/systemAdapters';
import { useAuth } from '../providers/AuthProvider';
import { useGamification } from '../providers/GamificationProvider';

export type FaseReto =
  | { fase: 'cargando' }
  /** No se puede jugar: sin reto, ya sellado, intentos agotados o estand no disponible. */
  | { fase: 'no_disponible'; titulo: string; mensaje: string }
  /** `bloqueaOtro`: el estand tiene otro reto que quedará bloqueado al empezar este (Spec 17). */
  | { fase: 'intro'; intento: number; maxIntentos: number; bloqueaOtro: boolean }
  /** Con `partida.revision` se está mostrando si la última respuesta fue correcta (Spec 17). */
  | { fase: 'cuestionario'; partida: PartidaCuestionario }
  /** `partida` cambia en cada intento para montar `MinijuegoReto` de nuevo. */
  | { fase: 'minijuego'; partida: number }
  | { fase: 'guardando' }
  | {
      fase: 'resultado';
      resultado: Exclude<ResultadoIntento, 'SUPERADO'>;
      aciertos: number | null;
      puntuacion: number | null;
      intentosRestantes: number;
    }
  /** `logros`: logros del estand conseguidos con el sello (Spec 12); vacío si ya estaba sellado. */
  | {
      fase: 'superado';
      stand: StampedStand;
      /** Aciertos del cuestionario; `null` en un minijuego. */
      aciertos: number | null;
      logros: EventAchievement[];
      /** `false` si el estand ya estaba sellado (carrera): no se ofrece valorarlo otra vez. */
      selloNuevo: boolean;
    };

interface Datos {
  stand: StampedStand;
  reto: RetoStand;
}

/**
 * Sesión del reto de un estand (Spec 13, TASK-49). Todo en SQLite: funciona sin conexión.
 * - `tipo` (Spec 17): reto elegido en el escáner. Se vuelve a comprobar aquí, así que abrir la
 *   ruta con el tipo bloqueado no permite jugarlo. Sin `tipo`, solo vale si el estand tiene uno.
 * - El intento se registra al empezar (cuestionario: al mostrar la primera pregunta; minijuego:
 *   con el `listo` del juego) como `ABANDONADO` y en curso. Un error antes no gasta intento.
 * - Al terminar se cierra con su resultado. Si se supera, `completarReto` cierra el intento y
 *   crea el sello en una sola transacción.
 * - Salir a mitad, o desmontar la pantalla, lo cierra como `ABANDONADO`.
 */
export function useRetoStand(standId: string | null, tipo: TipoReto | null = null) {
  const database = useSQLiteContext();
  const { perfil } = useAuth();
  const { bus, sincronizar } = useGamification();
  const userId = perfil?.id ?? null;
  const eventoId = perfil?.evento?.id ?? null;
  const retos = useMemo(() => new RetoRepository(database), [database]);
  const sellos = useMemo(() => new StampRepository(database), [database]);

  const [fase, setFase] = useState<FaseReto>({ fase: 'cargando' });
  const [datos, setDatos] = useState<Datos | null>(null);
  /** Intento en curso: promesa para no perder un fin de partida que llegue antes del id. */
  const intento = useRef<Promise<string> | null>(null);
  const montado = useRef(true);

  /** Lee el estado del reto sin tocar el estado de React (lo aplica `cargar`). */
  const leer = useCallback(async (): Promise<{ fase: FaseReto; datos: Datos | null }> => {
    const noDisponible = (titulo: string, mensaje: string, datos: Datos | null = null) => ({
      fase: { fase: 'no_disponible', titulo, mensaje } as const,
      datos,
    });
    if (!standId || !userId || !eventoId) {
      return noDisponible('Reto no disponible', 'Únete a un evento para jugar sus retos.');
    }
    const vista = await sellos.previewStamp({ userId, standId, eventoId });
    if (vista.kind === 'STAND_UNAVAILABLE') {
      return noDisponible('Estand no disponible', 'Este estand no es de tu evento o ya no está activo.');
    }
    if (vista.kind === 'ALREADY_STAMPED') {
      return noDisponible('Ya tenías este sello', `Ya conseguiste el sello de ${vista.stand.name}.`);
    }
    const delStand = await retos.getRetosDeStand(standId);
    const estado = estadoRetosDelAsistente(delStand, await retos.getIntentosDelStand(userId, standId));
    if (estado.kind === 'SIN_RETO' || estado.kind === 'SUPERADO') {
      return noDisponible('Este estand ya no tiene reto', 'Vuelve a escanearlo para conseguir el sello directamente.');
    }
    if (estado.kind === 'AGOTADO') {
      const reto = delStand.find((r) => r.tipo === estado.tipo) ?? null;
      return noDisponible(
        'Reto agotado',
        `${textoAgotado(estado.maxIntentos)} No puedes conseguir el sello de ${vista.stand.name}.`,
        reto ? { stand: vista.stand, reto } : null,
      );
    }
    const opcion =
      tipo === null
        ? estado.opciones.length === 1
          ? estado.opciones[0]
          : undefined
        : estado.opciones.find((o) => o.reto.tipo === tipo);
    if (!opcion) {
      return noDisponible(
        'Reto no disponible',
        estado.tipoBloqueado !== null
          ? 'Ya empezaste el otro reto de este estand: solo puedes jugar ese.'
          : 'Vuelve a escanear el estand para elegir un reto.',
      );
    }
    return {
      fase: {
        fase: 'intro',
        intento: opcion.intento,
        maxIntentos: opcion.maxIntentos,
        bloqueaOtro: estado.tipoBloqueado === null && estado.opciones.length > 1,
      },
      datos: { stand: vista.stand, reto: opcion.reto },
    };
  }, [eventoId, retos, sellos, standId, tipo, userId]);

  const cargar = useCallback(
    () =>
      leer()
        .then((leido) => {
          if (!montado.current) return;
          setDatos(leido.datos);
          setFase(leido.fase);
        })
        .catch((fallo: unknown) => {
          console.warn('No se pudo cargar el reto.', fallo);
          if (montado.current) setFase({ fase: 'no_disponible', titulo: 'Error', mensaje: 'No se pudo cargar el reto.' });
        }),
    [leer],
  );

  useEffect(() => {
    montado.current = true;
    void cargar();
  }, [cargar]);

  const registrarIntento = useCallback(() => {
    if (!datos || !userId || !eventoId || intento.current) return;
    intento.current = retos.iniciarIntento({ retoId: datos.reto.id, standId: datos.stand.id, eventoId, userId });
  }, [datos, eventoId, retos, userId]);

  /** Cierra el intento en curso como abandonado (salir a mitad o desmontar). */
  const abandonar = useCallback(async () => {
    const pendiente = intento.current;
    intento.current = null;
    if (!pendiente) return;
    try {
      await retos.cerrarIntento(await pendiente, { resultado: 'ABANDONADO' });
    } catch (fallo: unknown) {
      // Si falla, queda en curso y se cierra como ABANDONADO al reabrir la app.
      console.warn('No se pudo cerrar el intento abandonado.', fallo);
    }
  }, [retos]);

  // Desmontar con un intento en curso (atrás del sistema, cambio de pestaña) lo gasta.
  useEffect(
    () => () => {
      montado.current = false;
      void abandonar();
    },
    [abandonar],
  );

  const terminar = useCallback(
    async (resultado: ResultadoIntento, aciertos: number | null, puntuacion: number | null) => {
      const pendiente = intento.current;
      if (!pendiente || !datos || !userId || !eventoId) return;
      intento.current = null;
      setFase({ fase: 'guardando' });
      try {
        const intentoId = await pendiente;
        if (resultado === 'SUPERADO') {
          const sellado = await sellos.completarReto({
            userId,
            eventoId,
            standId: datos.stand.id,
            intentoId,
            aciertos,
            puntuacion,
          });
          // Sello e intento ya en SQLite: se suben en cuanto haya red (Spec 12, premio de salida).
          sincronizar();
          if (!montado.current) return;
          if (sellado.kind === 'STAND_UNAVAILABLE') {
            setFase({ fase: 'no_disponible', titulo: 'Estand no disponible', mensaje: 'Este estand ya no está activo.' });
            return;
          }
          const logros = sellado.kind === 'NEW_STAMP' ? sellado.logros : [];
          setFase({
            fase: 'superado',
            stand: sellado.stand,
            aciertos,
            logros,
            selloNuevo: sellado.kind === 'NEW_STAMP',
          });
          const anuncio = `¡Reto superado! Has conseguido el sello de ${sellado.stand.name}.${textoLogrosConseguidos(logros)}`;
          AccessibilityInfo.announceForAccessibility(anuncio);
          void playHaptic('success');
          // Solo un sello nuevo (Spec 13, US-13.7): si ya estaba sellado no se anuncia.
          if (sellado.kind === 'NEW_STAMP') anunciarSelloConseguido(bus, systemClock);
          anunciarLogrosConseguidos(bus, systemClock, logros);
          // Aviso flotante del sello y de cada logro (Spec 17, US-17.5).
          if (sellado.kind === 'NEW_STAMP') anunciarRecompensas(bus, systemClock, recompensasDeSello(sellado.stand, logros));
          return;
        }
        await retos.cerrarIntento(intentoId, { resultado, aciertos, puntuacion });
        const intentosRestantes = intentosRestantesDeTipo(
          datos.reto.tipo,
          await retos.getIntentosDelStand(userId, datos.stand.id),
        );
        if (!montado.current) return;
        setFase({ fase: 'resultado', resultado, aciertos, puntuacion, intentosRestantes });
        AccessibilityInfo.announceForAccessibility(
          `Reto no superado. ${intentosRestantes > 0 ? `Te quedan ${intentosRestantes === 1 ? '1 intento' : `${intentosRestantes} intentos`}.` : 'No te quedan intentos.'}`,
        );
        void playHaptic('warning');
      } catch (fallo: unknown) {
        console.warn('No se pudo guardar el resultado del reto.', fallo);
        if (montado.current) {
          setFase({ fase: 'no_disponible', titulo: 'Error', mensaje: 'No se pudo guardar el resultado del reto.' });
        }
      }
    },
    [datos, eventoId, retos, sellos, userId, bus, sincronizar],
  );

  const empezar = useCallback(() => {
    if (!datos) return;
    if (datos.reto.tipo === 'CUESTIONARIO') {
      registrarIntento();
      setFase({ fase: 'cuestionario', partida: iniciarPartidaCuestionario(datos.reto, Math.random) });
    } else {
      setFase({ fase: 'minijuego', partida: Date.now() });
    }
  }, [datos, registrarIntento]);

  /** Responde y muestra si se acertó (Spec 17, US-17.3); no avanza hasta `siguiente`. */
  const responder = useCallback(
    (opcion: number | null) => {
      if (fase.fase !== 'cuestionario' || datos?.reto.tipo !== 'CUESTIONARIO') return;
      const partida = responderPregunta(fase.partida, opcion);
      if (partida === fase.partida || !partida.revision) return;
      setFase({ fase: 'cuestionario', partida });
      const { revision } = partida;
      const pregunta = partida.preguntas[revision.indice];
      const correcta = pregunta?.opciones[revision.opcionCorrecta] ?? '';
      AccessibilityInfo.announceForAccessibility(
        revision.acierto
          ? '¡Correcto!'
          : `${revision.opcionElegida === null ? 'Se acabó el tiempo' : 'Incorrecto'}. La respuesta correcta era ${correcta}.`,
      );
      void playHaptic(revision.acierto ? 'success' : 'warning');
    },
    [datos, fase],
  );

  /** Cierra la revisión: pasa a la pregunta siguiente o corrige el cuestionario. */
  const siguiente = useCallback(() => {
    if (fase.fase !== 'cuestionario' || datos?.reto.tipo !== 'CUESTIONARIO') return;
    const partida = siguientePregunta(fase.partida);
    if (!cuestionarioTerminado(partida)) {
      setFase({ fase: 'cuestionario', partida });
      return;
    }
    const { resultado, aciertos } = resultadoCuestionario(datos.reto, partida);
    void terminar(resultado, aciertos, null);
  }, [datos, fase, terminar]);

  const finMinijuego = useCallback(
    (finalScore: number) => {
      if (datos?.reto.tipo !== 'MINIJUEGO') return;
      void terminar(corregirMinijuego(datos.reto, finalScore), null, finalScore);
    },
    [datos, terminar],
  );

  const salir = useCallback(async () => {
    await abandonar();
  }, [abandonar]);

  const jugarOtraVez = useCallback(() => {
    setFase({ fase: 'cargando' });
    void cargar();
  }, [cargar]);

  return {
    fase,
    reto: datos?.reto ?? null,
    stand: datos?.stand ?? null,
    empezar,
    responder,
    siguiente,
    /** Para `MinijuegoReto.onListo`: el juego empezó, el intento cuenta. */
    minijuegoListo: registrarIntento,
    finMinijuego,
    salir,
    jugarOtraVez,
  };
}
