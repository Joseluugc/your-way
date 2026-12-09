/**
 * Pegatina NFC de un estand (Spec 16, US-16.1 y US-16.2) o de una sala (Spec 17: el asistente la
 * escanea para conseguir los logros de la sala). TypeScript puro: no depende de React Native ni de
 * Expo. Un «punto» es el estand o la sala dueños de la pegatina; las funciones `…Estand` son las
 * del punto con `tipo: 'STAND'`.
 *
 * El `STAFF` o el `ADMIN` organizador lee la pegatina desde la ficha del estand. Solo cuenta el UID
 * de hardware: no se graba nada y un uid sacado de un texto NDEF no se acepta, porque se puede
 * copiar. La decisión se toma con el `nfc_tags` local y se guarda `pending`, sin red; la sube
 * `syncEtiquetasEstand`. Si el servidor la rechaza, la fila queda borrada con su motivo en
 * `rechazo` y la ficha lo avisa.
 */

import type { HapticPattern } from './nfcFeedback.ts';
import { NfcReadError, type NfcReader, type NfcReadFailureReason } from './nfcReader.ts';
import { normalizeTagUid, type NfcTagType } from './nfcTag.ts';
import { finalUid } from './vincularPulsera.ts';

/** Por qué el servidor no aceptó una pegatina asignada sin red. */
export type MotivoRechazoEtiquetaEstand =
  /** El UID ya es otra etiqueta activa del evento (pulsera o pegatina de otro estand). */
  | 'ETIQUETA_EN_USO'
  /** Otro móvil asignó antes otra pegatina a este estand. */
  | 'ESTAND_CON_OTRA_ETIQUETA'
  /** Otro móvil asignó antes otra pegatina a esta sala (Spec 17). */
  | 'SALA_CON_OTRA_ETIQUETA'
  /** La RLS o un CHECK la rechazan (p. ej. ya no se gestiona el evento). */
  | 'NO_PERMITIDA';

/** Dueño de una pegatina fija: un estand (`STAND_POINT`) o una sala (`ZONE_CHECKPOINT`). */
export type TipoPunto = 'STAND' | 'SALA';

export const TIPO_ETIQUETA_DE_PUNTO: Readonly<Record<TipoPunto, 'STAND_POINT' | 'ZONE_CHECKPOINT'>> = {
  STAND: 'STAND_POINT',
  SALA: 'ZONE_CHECKPOINT',
};

/** Pegatina de un estand o una sala tal y como está en el `nfc_tags` local. */
export interface EtiquetaEstand {
  id: string;
  /** UID normalizado. */
  uid: string;
  /** Estand o sala dueños de la pegatina (según `tipo`). */
  tipo: TipoPunto;
  /** Id del punto: el estand (`tipo` `STAND`) o la sala (`tipo` `SALA`). */
  standId: string;
  eventoId: string;
  createdAt: string;
  deletedAt: string | null;
  syncStatus: 'pending' | 'synced';
  rechazo: MotivoRechazoEtiquetaEstand | null;
}

/** Etiqueta activa del evento con un UID dado, con el nombre de su estand o su sala. */
export interface EtiquetaDelEvento {
  type: NfcTagType;
  standId: string | null;
  standName: string | null;
  zoneId?: string | null;
  zoneName?: string | null;
}

export interface NuevaEtiquetaEstand {
  id: string;
  uid: string;
  /** Id del estand o de la sala (el tipo lo fija el repositorio). */
  standId: string;
  eventoId: string;
}

/** Persistencia local. Lo implementa `EtiquetaEstandRepository`. */
export interface EtiquetaEstandRepositoryPort {
  /** Etiqueta activa del evento con ese UID (comparado normalizado), o `null`. */
  etiquetaDelEvento(eventoId: string, uid: string): Promise<EtiquetaDelEvento | null>;
  /** Pegatina activa del estand, o `null`. */
  etiquetaActiva(standId: string): Promise<EtiquetaEstand | null>;
  /**
   * En una transacción: libera (borrado lógico, `pending`) la pegatina activa del estand e
   * inserta la nueva como `pending`.
   */
  guardarAsignacion(nueva: NuevaEtiquetaEstand, ahora: string): Promise<void>;
  /** Libera la pegatina activa del estand (`pending`). Devuelve `false` si no tenía. */
  quitar(standId: string, ahora: string): Promise<boolean>;
}

export interface EstandDeLaEtiqueta {
  eventoId: string;
  /** Id del estand o de la sala. */
  standId: string;
  /** Por defecto, `STAND`. */
  tipo?: TipoPunto;
}

export type ResultadoAsignacion =
  /** Guardada como pendiente. `cambiada`: la anterior deja de valer. */
  | { resultado: 'ASIGNADA'; uid: string; cambiada: boolean }
  /** Leída y libre para un estand que aún no está guardado: se asigna al guardarlo. */
  | { resultado: 'LEIDA'; uid: string }
  /** Ya era la pegatina de este estand: no cambia nada. */
  | { resultado: 'YA_ASIGNADA'; uid: string }
  | { resultado: 'PULSERA_DE_PERSONA'; uid: string }
  | { resultado: 'ETIQUETA_DE_OTRO_ESTAND'; uid: string; standName: string | null }
  /** La pegatina de otra sala del evento (Spec 17). */
  | { resultado: 'ETIQUETA_DE_OTRA_SALA'; uid: string; zoneName: string | null }
  /** Otro punto fijo del evento sin dueño conocido. */
  | { resultado: 'ETIQUETA_EN_USO'; uid: string }
  /** Sin UID de hardware válido o con el uid sacado de un texto NDEF. */
  | { resultado: 'LECTURA_NO_VALIDA' }
  | { resultado: 'NFC_NO_DISPONIBLE' }
  | { resultado: 'CANCELADA' }
  | { resultado: 'ERROR_LECTURA'; motivo: NfcReadFailureReason };

export interface AsignarEtiquetaDeps {
  reader: NfcReader;
  repositorio: EtiquetaEstandRepositoryPort;
  now: () => Date;
  newId: () => string;
}

/** Resultado de una lectura que no se puede asignar (no se guarda nada). */
export type EtiquetaNoAsignable = Exclude<
  ResultadoAsignacion,
  { resultado: 'ASIGNADA' } | { resultado: 'LEIDA' }
>;

/** Lee el UID de hardware; un fallo de lectura sale como resultado. */
async function leerUid(reader: NfcReader): Promise<{ uid: string } | EtiquetaNoAsignable> {
  let lectura;
  try {
    lectura = await reader.readTag();
  } catch (error) {
    const motivo: NfcReadFailureReason = error instanceof NfcReadError ? error.reason : 'FAILED';
    if (motivo === 'CANCELLED') return { resultado: 'CANCELADA' };
    if (motivo === 'UNSUPPORTED') return { resultado: 'NFC_NO_DISPONIBLE' };
    if (motivo === 'UNREADABLE') return { resultado: 'LECTURA_NO_VALIDA' };
    return { resultado: 'ERROR_LECTURA', motivo };
  }

  // La identidad es el UID físico: un texto NDEF se puede copiar a otra etiqueta.
  const uid = lectura.source === 'NDEF' ? null : normalizeTagUid(lectura.uid);
  return uid ? { uid } : { resultado: 'LECTURA_NO_VALIDA' };
}

/**
 * Comprueba con el `nfc_tags` local si el UID se puede asignar al punto (`standId` `null`: un
 * estand que aún no está guardado). Devuelve `null` si está libre.
 */
export async function comprobarEtiquetaLibre(
  repositorio: Pick<EtiquetaEstandRepositoryPort, 'etiquetaDelEvento'>,
  eventoId: string,
  standId: string | null,
  uid: string,
  tipo: TipoPunto = 'STAND',
): Promise<EtiquetaNoAsignable | null> {
  const etiqueta = await repositorio.etiquetaDelEvento(eventoId, uid);
  if (!etiqueta) return null;
  switch (etiqueta.type) {
    case 'USER_WRISTBAND':
      return { resultado: 'PULSERA_DE_PERSONA', uid };
    case 'ZONE_CHECKPOINT':
      if (tipo === 'SALA' && standId !== null && etiqueta.zoneId === standId) {
        return { resultado: 'YA_ASIGNADA', uid };
      }
      return etiqueta.zoneName !== undefined
        ? { resultado: 'ETIQUETA_DE_OTRA_SALA', uid, zoneName: etiqueta.zoneName ?? null }
        : { resultado: 'ETIQUETA_EN_USO', uid };
    case 'STAND_POINT':
      return tipo === 'STAND' && standId !== null && etiqueta.standId === standId
        ? { resultado: 'YA_ASIGNADA', uid }
        : { resultado: 'ETIQUETA_DE_OTRO_ESTAND', uid, standName: etiqueta.standName };
  }
}

/**
 * Lee una pegatina y la asigna al estand. Nunca usa la red ni escribe en la pegatina. Un error de
 * la base local se propaga; los de la lectura salen como resultado y nada queda guardado.
 */
export async function asignarEtiquetaEstand(
  deps: AsignarEtiquetaDeps,
  estand: EstandDeLaEtiqueta,
): Promise<ResultadoAsignacion> {
  const lectura = await leerUid(deps.reader);
  if ('resultado' in lectura) return lectura;
  const { uid } = lectura;

  const conflicto = await comprobarEtiquetaLibre(
    deps.repositorio,
    estand.eventoId,
    estand.standId,
    uid,
    estand.tipo ?? 'STAND',
  );
  if (conflicto) return conflicto;

  const anterior = await deps.repositorio.etiquetaActiva(estand.standId);
  await deps.repositorio.guardarAsignacion(
    { id: deps.newId(), uid, standId: estand.standId, eventoId: estand.eventoId },
    deps.now().toISOString(),
  );
  return { resultado: 'ASIGNADA', uid, cambiada: anterior !== null };
}

/**
 * Formulario de un estand nuevo: lee la pegatina y comprueba que está libre, sin guardar nada.
 * La asigna `guardarEtiquetaEstandNuevo` cuando el estand ya existe en SQLite.
 */
export async function leerEtiquetaEstandNuevo(
  deps: Pick<AsignarEtiquetaDeps, 'reader' | 'repositorio'>,
  eventoId: string,
): Promise<ResultadoAsignacion> {
  const lectura = await leerUid(deps.reader);
  if ('resultado' in lectura) return lectura;
  const conflicto = await comprobarEtiquetaLibre(deps.repositorio, eventoId, null, lectura.uid);
  return conflicto ?? { resultado: 'LEIDA', uid: lectura.uid };
}

/**
 * Asigna al estand recién guardado la pegatina leída en su formulario. Vuelve a comprobarla, por
 * si se asignó a otro estand mientras tanto; si no está libre no guarda nada y devuelve el motivo.
 */
export async function guardarEtiquetaEstandNuevo(
  deps: Omit<AsignarEtiquetaDeps, 'reader'>,
  estand: EstandDeLaEtiqueta,
  uid: string,
): Promise<ResultadoAsignacion> {
  const conflicto = await comprobarEtiquetaLibre(deps.repositorio, estand.eventoId, estand.standId, uid);
  if (conflicto) return conflicto;
  const anterior = await deps.repositorio.etiquetaActiva(estand.standId);
  await deps.repositorio.guardarAsignacion(
    { id: deps.newId(), uid, standId: estand.standId, eventoId: estand.eventoId },
    deps.now().toISOString(),
  );
  return { resultado: 'ASIGNADA', uid, cambiada: anterior !== null };
}

/** Quita la pegatina del estand, sin red. Devuelve `false` si no tenía ninguna. */
export function quitarEtiquetaEstand(
  repositorio: EtiquetaEstandRepositoryPort,
  standId: string,
  now: () => Date,
): Promise<boolean> {
  return repositorio.quitar(standId, now().toISOString());
}

// --- estado de la pegatina del estand ------------------------------------------------

export type EstadoEtiquetaEstand =
  | { estado: 'SIN_ETIQUETA' }
  /** Asignada en este móvil y pendiente de subir (o su retirada pendiente). */
  | { estado: 'PENDIENTE'; uid: string }
  | { estado: 'ASIGNADA'; uid: string }
  /** La última asignación la rechazó el servidor y no hay otra activa. */
  | { estado: 'RECHAZADA'; uid: string; motivo: MotivoRechazoEtiquetaEstand };

/** Estado a partir de la pegatina activa y de la última del estand (activa o no). */
export function calcularEstadoEtiqueta(
  activa: EtiquetaEstand | null,
  ultima: EtiquetaEstand | null,
): EstadoEtiquetaEstand {
  if (activa) {
    return activa.syncStatus === 'pending'
      ? { estado: 'PENDIENTE', uid: activa.uid }
      : { estado: 'ASIGNADA', uid: activa.uid };
  }
  if (ultima?.rechazo) {
    return { estado: 'RECHAZADA', uid: ultima.uid, motivo: ultima.rechazo };
  }
  return { estado: 'SIN_ETIQUETA' };
}

const TEXTO_RECHAZO: Record<MotivoRechazoEtiquetaEstand, string> = {
  ETIQUETA_EN_USO: 'Esta pegatina ya está asignada en el evento. Asigna otra.',
  ESTAND_CON_OTRA_ETIQUETA: 'Otro móvil asignó antes otra pegatina a este estand.',
  SALA_CON_OTRA_ETIQUETA: 'Otro móvil asignó antes otra pegatina a esta sala.',
  NO_PERMITIDA: 'No tienes permiso para asignar pegatinas en este evento.',
};

export interface TextoEstadoEtiqueta {
  titulo: string;
  detalle: string;
}

export function describirEstadoEtiqueta(
  estado: EstadoEtiquetaEstand,
  tipo: TipoPunto = 'STAND',
): TextoEstadoEtiqueta {
  switch (estado.estado) {
    case 'SIN_ETIQUETA':
      return {
        titulo: 'Sin etiqueta NFC',
        detalle:
          tipo === 'SALA'
            ? 'Asigna la pegatina de la sala para que los asistentes consigan sus logros.'
            : 'Asigna la pegatina del estand para que los asistentes puedan sellarlo.',
      };
    case 'PENDIENTE':
      return {
        titulo: `Etiqueta ${finalUid(estado.uid)}`,
        detalle: 'Pendiente de sincronizar: se enviará cuando haya conexión.',
      };
    case 'ASIGNADA':
      return { titulo: `Etiqueta ${finalUid(estado.uid)}`, detalle: 'Confirmada con el servidor.' };
    case 'RECHAZADA':
      return {
        titulo: `Etiqueta ${finalUid(estado.uid)} rechazada`,
        detalle: TEXTO_RECHAZO[estado.motivo],
      };
  }
}

// --- respuesta a la asignación --------------------------------------------------------

export interface RespuestaAsignacion {
  exito: boolean;
  haptic: HapticPattern;
  /** Icono visible, distinto por tipo de resultado (no depende del color). */
  icono: string;
  titulo: string;
  mensaje: string;
  /** Texto completo para el lector de pantalla. */
  anuncio: string;
}

const MENSAJE_LECTURA: Record<NfcReadFailureReason, string> = {
  CANCELLED: 'Lectura cancelada.',
  TIMEOUT: 'No se ha detectado ninguna etiqueta. Vuelve a intentarlo.',
  UNSUPPORTED: 'Este móvil no tiene NFC.',
  UNREADABLE: 'No se puede usar esta etiqueta: no da un identificador físico válido.',
  FAILED: 'No se pudo leer la etiqueta. Acércala de nuevo al móvil.',
};

function respuesta(exito: boolean, haptic: HapticPattern, titulo: string, mensaje: string): RespuestaAsignacion {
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
export function describirAsignacion(
  resultado: ResultadoAsignacion,
  tipo: TipoPunto = 'STAND',
): RespuestaAsignacion {
  const noAsignada = 'Etiqueta no asignada';
  const este = tipo === 'SALA' ? 'esta sala' : 'este estand';
  switch (resultado.resultado) {
    case 'ASIGNADA':
      return respuesta(
        true,
        'success',
        'Etiqueta asignada',
        `La pegatina ${finalUid(resultado.uid)} es la de ${este}.${
          resultado.cambiada ? ' La anterior ha dejado de funcionar.' : ''
        } Se confirmará con el servidor cuando haya conexión.`,
      );
    case 'LEIDA':
      return respuesta(
        true,
        'success',
        'Pegatina leída',
        `La pegatina ${finalUid(resultado.uid)} se asignará a ${este} al guardarlo.`,
      );
    case 'YA_ASIGNADA':
      return respuesta(true, 'success', 'Etiqueta asignada', `Esta pegatina ya es la de ${este}.`);
    case 'PULSERA_DE_PERSONA':
      return respuesta(false, 'error', noAsignada, 'Es la pulsera de una persona del evento.');
    case 'ETIQUETA_DE_OTRO_ESTAND':
      return respuesta(
        false,
        'error',
        noAsignada,
        resultado.standName
          ? `Esta pegatina ya es la del estand «${resultado.standName}». Quítala de allí primero.`
          : 'Esta pegatina ya es la de otro estand. Quítala de allí primero.',
      );
    case 'ETIQUETA_DE_OTRA_SALA':
      return respuesta(
        false,
        'error',
        noAsignada,
        resultado.zoneName
          ? `Esta pegatina ya es la de la sala «${resultado.zoneName}». Quítala de allí primero.`
          : 'Esta pegatina ya es la de otra sala. Quítala de allí primero.',
      );
    case 'ETIQUETA_EN_USO':
      return respuesta(false, 'error', noAsignada, 'Esta etiqueta ya está en uso en el evento.');
    case 'LECTURA_NO_VALIDA':
      return respuesta(false, 'warning', noAsignada, MENSAJE_LECTURA.UNREADABLE);
    case 'NFC_NO_DISPONIBLE':
      return respuesta(false, 'warning', 'NFC no disponible', MENSAJE_LECTURA.UNSUPPORTED);
    case 'CANCELADA':
      return respuesta(false, 'warning', 'Lectura cancelada', 'No se ha cambiado nada.');
    case 'ERROR_LECTURA':
      return respuesta(false, 'warning', noAsignada, MENSAJE_LECTURA[resultado.motivo]);
  }
}
