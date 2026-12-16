/**
 * Vincular la pulsera propia desde el propio móvil (Spec 15, US-15.1 y US-15.2).
 * TypeScript puro: no depende de React Native ni de Expo.
 *
 * Offline-first: en una sola sesión NFC se lee el UID de hardware, se decide con el `nfc_tags`
 * local si la pulsera se puede vincular, se graba el registro `p1` y, comprobada la relectura,
 * se guarda la vinculación en SQLite como pendiente. La sube `syncPulseras` cuando hay red; si
 * el servidor la rechaza (la pulsera era de otra persona y este móvil aún no lo sabía), la fila
 * queda con borrado lógico y el motivo en `rechazo`.
 */

import type { HapticPattern } from './nfcFeedback.ts';
import { NfcWriteError, type NfcReader, type NfcWriteFailureReason } from './nfcReader.ts';
import type { NfcTagType } from './nfcTag.ts';

/** Por qué el servidor no aceptó una vinculación hecha sin red. */
export type MotivoRechazoPulsera =
  /** Otra persona del evento ya tenía esa pulsera (o es un punto fijo). */
  | 'PULSERA_DE_OTRO'
  /** El servidor ya tiene otra pulsera activa de esta persona (p. ej. vinculada desde otro móvil). */
  | 'OTRA_PULSERA_ACTIVA'
  /** La RLS o un CHECK la rechazan (p. ej. ya no es miembro del evento). */
  | 'NO_PERMITIDA';

/** Pulsera propia tal y como está en el `nfc_tags` local. */
export interface PulseraPropia {
  id: string;
  /** UID normalizado. */
  uid: string;
  userId: string;
  eventoId: string;
  createdAt: string;
  deletedAt: string | null;
  syncStatus: 'pending' | 'synced';
  rechazo: MotivoRechazoPulsera | null;
}

/** Etiqueta activa del evento con un UID dado: una pulsera (de alguien) o un punto fijo. */
export interface EtiquetaActiva {
  type: NfcTagType;
  userId: string | null;
}

export interface NuevaPulsera {
  id: string;
  uid: string;
  userId: string;
  eventoId: string;
}

/** Persistencia local. Lo implementa `PulseraRepository`. */
export interface PulseraRepositoryPort {
  /** Etiqueta activa del evento con ese UID (comparado normalizado), o `null`. */
  buscarEtiquetaActiva(eventoId: string, uid: string): Promise<EtiquetaActiva | null>;
  /** Pulsera activa de la persona en el evento, o `null`. */
  pulseraActiva(userId: string, eventoId: string): Promise<PulseraPropia | null>;
  /**
   * En una transacción: libera (borrado lógico, `pending`) las pulseras activas de la persona
   * en el evento e inserta la nueva como `pending`.
   */
  guardarVinculacion(nueva: NuevaPulsera, ahora: string): Promise<void>;
}

export interface PerfilPulsera {
  userId: string;
  eventoId: string;
}

export type ResultadoVinculacion =
  /** Grabada y guardada como pendiente. `revinculada`: la anterior deja de valer. */
  | { resultado: 'VINCULADA'; uid: string; revinculada: boolean }
  /** Ya era la pulsera propia: se ha vuelto a grabar el registro, sin cambiar nada más. */
  | { resultado: 'YA_VINCULADA'; uid: string }
  | { resultado: 'PULSERA_DE_OTRO'; uid: string }
  /** El UID es un punto fijo (estand o sala) del evento. */
  | { resultado: 'ETIQUETA_EN_USO'; uid: string }
  | { resultado: 'NFC_NO_DISPONIBLE' }
  | { resultado: 'CANCELADA' }
  | { resultado: 'ERROR_ESCRITURA'; motivo: NfcWriteFailureReason };

export interface VincularPulseraDeps {
  reader: NfcReader;
  repositorio: PulseraRepositoryPort;
  perfil: PerfilPulsera;
  now: () => Date;
  newId: () => string;
}

type Decision =
  | { tipo: 'RECHAZO'; resultado: 'PULSERA_DE_OTRO' | 'ETIQUETA_EN_USO' }
  | { tipo: 'YA_VINCULADA' }
  | { tipo: 'NUEVA'; revinculada: boolean };

/**
 * Vincula la pulsera que se acerque. Nunca usa la red. Un error de la base local se propaga;
 * los de la etiqueta salen como `ERROR_ESCRITURA` y nada queda guardado.
 */
export async function vincularPulsera(deps: VincularPulseraDeps): Promise<ResultadoVinculacion> {
  const { userId, eventoId } = deps.perfil;
  let escritura;
  try {
    escritura = await deps.reader.writeWristband<Decision>(async (uid) => {
      const etiqueta = await deps.repositorio.buscarEtiquetaActiva(eventoId, uid);
      if (etiqueta && etiqueta.type !== 'USER_WRISTBAND') {
        return { write: false, value: { tipo: 'RECHAZO', resultado: 'ETIQUETA_EN_USO' } };
      }
      if (etiqueta && etiqueta.userId !== userId) {
        return { write: false, value: { tipo: 'RECHAZO', resultado: 'PULSERA_DE_OTRO' } };
      }
      const record = { userId, eventoId };
      if (etiqueta) {
        return { write: true, record, value: { tipo: 'YA_VINCULADA' } };
      }
      const anterior = await deps.repositorio.pulseraActiva(userId, eventoId);
      return { write: true, record, value: { tipo: 'NUEVA', revinculada: anterior !== null } };
    });
  } catch (error) {
    if (!(error instanceof NfcWriteError)) throw error;
    if (error.reason === 'CANCELLED') return { resultado: 'CANCELADA' };
    if (error.reason === 'UNSUPPORTED') return { resultado: 'NFC_NO_DISPONIBLE' };
    return { resultado: 'ERROR_ESCRITURA', motivo: error.reason };
  }

  const { uid, value: decision } = escritura;
  switch (decision.tipo) {
    case 'RECHAZO':
      return { resultado: decision.resultado, uid };
    case 'YA_VINCULADA':
      return { resultado: 'YA_VINCULADA', uid };
    case 'NUEVA':
      await deps.repositorio.guardarVinculacion(
        { id: deps.newId(), uid, userId, eventoId },
        deps.now().toISOString(),
      );
      return { resultado: 'VINCULADA', uid, revinculada: decision.revinculada };
  }
}

// --- estado de la pulsera propia -------------------------------------------------------

export type EstadoPulsera =
  | { estado: 'SIN_VINCULAR' }
  /** Vinculada en este móvil y pendiente de subir. */
  | { estado: 'PENDIENTE'; uid: string }
  | { estado: 'VINCULADA'; uid: string }
  /** La última vinculación la rechazó el servidor y no hay otra activa. */
  | { estado: 'RECHAZADA'; uid: string; motivo: MotivoRechazoPulsera };

/**
 * Estado a partir de la pulsera activa y de la última pulsera propia del evento (la más
 * reciente, activa o no).
 */
export function calcularEstadoPulsera(
  activa: PulseraPropia | null,
  ultima: PulseraPropia | null,
): EstadoPulsera {
  if (activa) {
    return activa.syncStatus === 'pending'
      ? { estado: 'PENDIENTE', uid: activa.uid }
      : { estado: 'VINCULADA', uid: activa.uid };
  }
  if (ultima?.rechazo) {
    return { estado: 'RECHAZADA', uid: ultima.uid, motivo: ultima.rechazo };
  }
  return { estado: 'SIN_VINCULAR' };
}

/** Los 4 últimos caracteres del UID, para reconocer la pulsera sin mostrarlo entero. */
export function finalUid(uid: string): string {
  return `···${uid.slice(-4)}`;
}

const TEXTO_RECHAZO: Record<MotivoRechazoPulsera, string> = {
  PULSERA_DE_OTRO: 'El servidor no la ha aceptado: esa pulsera ya era de otra persona del evento.',
  OTRA_PULSERA_ACTIVA:
    'El servidor no la ha aceptado: ya tienes otra pulsera activa en el evento (quizá vinculada desde otro móvil).',
  NO_PERMITIDA: 'El servidor no la ha aceptado: comprueba que sigues siendo miembro del evento.',
};

export interface TextoEstadoPulsera {
  titulo: string;
  detalle: string;
}

export function describirEstadoPulsera(estado: EstadoPulsera): TextoEstadoPulsera {
  switch (estado.estado) {
    case 'SIN_VINCULAR':
      return {
        titulo: 'Sin pulsera vinculada',
        detalle: 'Vincula tu pulsera para que otros guarden tu contacto y el staff valide tu acceso.',
      };
    case 'PENDIENTE':
      return {
        titulo: `Pulsera vinculada ${finalUid(estado.uid)}`,
        detalle: 'Pendiente de confirmar con el servidor: se enviará cuando haya conexión.',
      };
    case 'VINCULADA':
      return {
        titulo: `Pulsera vinculada ${finalUid(estado.uid)}`,
        detalle: 'Confirmada con el servidor.',
      };
    case 'RECHAZADA':
      return {
        titulo: `Pulsera ${finalUid(estado.uid)} no vinculada`,
        detalle: `${TEXTO_RECHAZO[estado.motivo]} Vincula otra pulsera.`,
      };
  }
}

// --- respuesta a la vinculación ------------------------------------------------------

export interface RespuestaVinculacion {
  exito: boolean;
  haptic: HapticPattern;
  /** Icono visible, distinto por tipo de resultado (no depende del color). */
  icono: string;
  titulo: string;
  mensaje: string;
  /** Texto completo para el lector de pantalla. */
  anuncio: string;
}

const MENSAJE_ESCRITURA: Record<NfcWriteFailureReason, string> = {
  CANCELLED: 'Vinculación cancelada.',
  TIMEOUT: 'No se ha detectado ninguna pulsera. Vuelve a intentarlo.',
  UNSUPPORTED: 'Este móvil no tiene NFC.',
  UNREADABLE: 'No se ha podido leer el identificador de la pulsera. Vuelve a acercarla.',
  NOT_WRITABLE: 'Esta etiqueta no es compatible con Your Way. Usa una pulsera NFC NTAG.',
  READ_ONLY: 'La pulsera está protegida contra escritura. Usa otra pulsera.',
  NO_SPACE: 'La pulsera no tiene espacio para el registro de Your Way. Usa otra pulsera.',
  UNKNOWN_RECORD: 'No se pudo escribir en la pulsera. Vuelve a acercarla.',
  FAILED: 'No se pudo escribir en la pulsera. Vuelve a acercarla.',
};

function respuesta(
  exito: boolean,
  haptic: HapticPattern,
  titulo: string,
  mensaje: string,
): RespuestaVinculacion {
  return {
    exito,
    haptic,
    icono: exito ? '✓' : haptic === 'error' ? '✕' : '!',
    titulo,
    mensaje,
    anuncio: `${titulo}. ${mensaje}`,
  };
}

/** Texto, vibración y anuncio de cada resultado: la vibración nunca es el único aviso. */
export function describirVinculacion(resultado: ResultadoVinculacion): RespuestaVinculacion {
  switch (resultado.resultado) {
    case 'VINCULADA':
      return respuesta(
        true,
        'success',
        'Pulsera vinculada',
        `Tu pulsera ${finalUid(resultado.uid)} está lista.${
          resultado.revinculada ? ' La pulsera anterior ha dejado de funcionar.' : ''
        } Se confirmará con el servidor cuando haya conexión.`,
      );
    case 'YA_VINCULADA':
      return respuesta(
        true,
        'success',
        'Pulsera vinculada',
        `Esta pulsera ${finalUid(resultado.uid)} ya era tuya: se ha vuelto a grabar.`,
      );
    case 'PULSERA_DE_OTRO':
      return respuesta(false, 'error', 'Pulsera no vinculada', 'Esta pulsera ya es de otra persona del evento.');
    case 'ETIQUETA_EN_USO':
      return respuesta(false, 'error', 'Pulsera no vinculada', 'Esta etiqueta ya está en uso en el evento.');
    case 'NFC_NO_DISPONIBLE':
      return respuesta(false, 'warning', 'NFC no disponible', MENSAJE_ESCRITURA.UNSUPPORTED);
    case 'CANCELADA':
      return respuesta(false, 'warning', 'Vinculación cancelada', 'No se ha cambiado nada.');
    case 'ERROR_ESCRITURA':
      return respuesta(false, 'warning', 'Pulsera no vinculada', MENSAJE_ESCRITURA[resultado.motivo]);
  }
}

/**
 * Respuesta a desvincular la pulsera propia. Se libera sin red y sin acercar la pulsera (sirve
 * también si se ha perdido); el registro `p1` que quede grabado deja de valer porque la identidad
 * es el UID y ya no está activo en el evento.
 */
export function describirDesvinculacion(uid: string): RespuestaVinculacion {
  return respuesta(
    true,
    'success',
    'Pulsera desvinculada',
    `Tu pulsera ${finalUid(uid)} ha dejado de funcionar. Se confirmará con el servidor cuando haya conexión.`,
  );
}
