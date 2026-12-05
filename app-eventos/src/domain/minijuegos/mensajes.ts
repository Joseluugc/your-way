/**
 * Protocolo del puente entre React Native y la WebView de un minijuego (Spec 13b, TASK-47).
 * Lógica pura, sin React Native ni Expo. Lo importan los dos lados: el componente
 * `MinijuegoReto` y el runtime HTML de `minijuegos/runtime/`.
 */
import { esCodigoTecla, type CodigoTecla } from './catalogo.ts';

export interface HudMinijuego {
  score: number;
  /** `null` = el juego no usa vidas. */
  lives: number | null;
  level: number;
}

/** React Native → WebView (por `injectJavaScript`). */
export type MensajeHaciaJuego =
  | { tipo: 'tecla'; code: CodigoTecla; pulsada: boolean }
  | { tipo: 'pausa'; pausado: boolean };

/** WebView → React Native (por `window.ReactNativeWebView.postMessage`). */
export type MensajeDesdeJuego =
  | { tipo: 'listo' }
  | ({ tipo: 'hud' } & HudMinijuego)
  | { tipo: 'fin'; finalScore: number }
  | { tipo: 'error'; mensaje: string };

function esEnteroNoNegativo(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isInteger(valor) && valor >= 0;
}

function leerObjeto(datos: string): Record<string, unknown> | null {
  let valor: unknown;
  try {
    valor = JSON.parse(datos);
  } catch {
    return null;
  }
  if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return null;
  return valor as Record<string, unknown>;
}

/**
 * Valida un mensaje recibido desde la WebView. Devuelve `null` si el JSON no es válido,
 * si el tipo es desconocido o si una puntuación no es un entero mayor o igual que 0.
 */
export function parsearMensajeDesdeJuego(datos: string): MensajeDesdeJuego | null {
  const m = leerObjeto(datos);
  if (!m) return null;
  switch (m.tipo) {
    case 'listo':
      return { tipo: 'listo' };
    case 'hud':
      if (!esEnteroNoNegativo(m.score) || !esEnteroNoNegativo(m.level)) return null;
      if (m.lives !== null && !esEnteroNoNegativo(m.lives)) return null;
      return { tipo: 'hud', score: m.score, lives: m.lives, level: m.level };
    case 'fin':
      if (!esEnteroNoNegativo(m.finalScore)) return null;
      return { tipo: 'fin', finalScore: m.finalScore };
    case 'error':
      if (typeof m.mensaje !== 'string') return null;
      return { tipo: 'error', mensaje: m.mensaje };
    default:
      return null;
  }
}

/** Valida un mensaje recibido desde React Native. Lo usa el runtime HTML. */
export function parsearMensajeHaciaJuego(datos: string): MensajeHaciaJuego | null {
  const m = leerObjeto(datos);
  if (!m) return null;
  switch (m.tipo) {
    case 'tecla':
      if (!esCodigoTecla(m.code) || typeof m.pulsada !== 'boolean') return null;
      return { tipo: 'tecla', code: m.code, pulsada: m.pulsada };
    case 'pausa':
      if (typeof m.pausado !== 'boolean') return null;
      return { tipo: 'pausa', pausado: m.pausado };
    default:
      return null;
  }
}

export function serializarMensajeHaciaJuego(mensaje: MensajeHaciaJuego): string {
  return JSON.stringify(mensaje);
}
