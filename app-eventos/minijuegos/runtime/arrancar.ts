/**
 * Arranque de un minijuego dentro de la WebView (Spec 13b). Monta el canvas lógico de 640×480
 * escalado en modo `contain` y pixelado, ejecuta el bucle de `engine/loop.ts` y conecta el
 * juego con React Native:
 *
 * - React Native → juego: `window.__minijuego.recibir(json)` (mensajes `tecla` y `pausa`).
 * - Juego → React Native: `window.ReactNativeWebView.postMessage(json)` (`listo`, `hud`, `fin`, `error`).
 */
import {
  parsearMensajeHaciaJuego,
  type MensajeDesdeJuego,
} from "../../src/domain/minijuegos/mensajes.ts";
import { createLoop, type Loop } from "../engine/loop";
import type { GameDefinition, GameHud } from "../engine/types";
import { crearEntradaPuente } from "./entradaPuente";

const ANCHO = 640;
const ALTO = 480;

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(datos: string): void };
    __minijuego?: { recibir(datos: string): void };
  }
}

function enviar(mensaje: MensajeDesdeJuego): void {
  window.ReactNativeWebView?.postMessage(JSON.stringify(mensaje));
}

/** El puente solo admite enteros ≥ 0: se normaliza lo que devuelva el juego. */
function entero(valor: number): number {
  return Number.isFinite(valor) ? Math.max(0, Math.floor(valor)) : 0;
}

function aplicarEstilos(canvas: HTMLCanvasElement): void {
  const raiz = document.documentElement.style;
  raiz.height = "100%";
  raiz.background = "#0a0a0f";
  const cuerpo = document.body.style;
  cuerpo.margin = "0";
  cuerpo.height = "100%";
  cuerpo.overflow = "hidden";
  cuerpo.touchAction = "none";
  cuerpo.userSelect = "none";
  const estilo = canvas.style;
  estilo.display = "block";
  estilo.width = "100%";
  estilo.height = "100%";
  estilo.objectFit = "contain";
  estilo.imageRendering = "pixelated";
}

export function arrancar(definicion: GameDefinition): void {
  window.addEventListener("error", (evento) => {
    enviar({ tipo: "error", mensaje: String(evento.message) });
  });

  try {
    const canvas = document.createElement("canvas");
    canvas.width = ANCHO;
    canvas.height = ALTO;
    aplicarEstilos(canvas);
    document.body.appendChild(canvas);

    const g = canvas.getContext("2d");
    if (!g) throw new Error("Canvas 2D no disponible");

    const entrada = crearEntradaPuente();
    let terminado = false;
    let pausado = false;
    let bucle: Loop | null = null;

    const juego = definicion.create({
      width: ANCHO,
      height: ALTO,
      input: entrada,
      onHud: (hud: GameHud) => {
        enviar({
          tipo: "hud",
          score: entero(hud.score),
          lives: hud.lives === null ? null : entero(hud.lives),
          level: entero(hud.level),
        });
      },
      onGameOver: (finalScore: number) => {
        if (terminado) return;
        terminado = true;
        enviar({ tipo: "fin", finalScore: entero(finalScore) });
      },
    });

    window.__minijuego = {
      recibir(datos: string) {
        const mensaje = parsearMensajeHaciaJuego(datos);
        if (!mensaje) return;
        if (mensaje.tipo === "pausa") {
          pausado = mensaje.pausado;
          entrada.liberarTodas();
          bucle?.setPaused(pausado);
          return;
        }
        // En pausa se ignoran las pulsaciones; las sueltas siempre se aplican.
        if (mensaje.pulsada && pausado) return;
        entrada.aplicar(mensaje.code, mensaje.pulsada);
      },
    };

    bucle = createLoop(
      (dtMs) => {
        if (terminado) return;
        juego.update(dtMs);
        entrada.endStep();
      },
      () => {
        g.imageSmoothingEnabled = false;
        juego.render(g);
      },
    );
    bucle.start();
    enviar({ tipo: "listo" });
  } catch (error) {
    enviar({ tipo: "error", mensaje: error instanceof Error ? error.message : String(error) });
  }
}
