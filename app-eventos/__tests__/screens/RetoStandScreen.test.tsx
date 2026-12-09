import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import type { ResultadoIntento, RetoStand } from '../../src/domain/retos/reto';
import RetoStandScreen from '../../src/screens/RetoStandScreen';
import {
  findContrastIssues,
  findUnlabeledInteractive,
  formatContrastIssues,
  type HostNode,
} from '../helpers/accessibilityAudit';

const EVENTO = 'evento-demo';
const STAND = { id: 's-tech', name: 'Tech Solutions' };
const CUESTIONARIO: RetoStand = {
  id: 'r1',
  standId: STAND.id,
  tipo: 'CUESTIONARIO',
  preguntas: [
    { enunciado: '¿2 + 2?', opciones: ['3', '4'], correcta: 1 },
    { enunciado: '¿Color del cielo?', opciones: ['Azul', 'Verde'], correcta: 0 },
  ],
  aciertosMinimos: 2,
  segundosPorPregunta: null,
};
const MINIJUEGO: RetoStand = {
  id: 'r2',
  standId: STAND.id,
  tipo: 'MINIJUEGO',
  minijuegoId: 'caida',
  puntuacionMinima: 40,
  limiteSegundos: null,
};

const mockPerfil: PerfilActivo = {
  id: 'u-ana',
  nombre: 'Ana',
  email: 'a@ejemplo.com',
  rol: 'USER',
  evento: { id: EVENTO, titulo: 'Demo', rol: 'ATTENDEE' },
};
let mockReto: RetoStand | null = null;
/** Otro reto del estand (Spec 17: un quiz y un juego a la vez). */
let mockOtroReto: RetoStand | null = null;
/** `?tipo=` de la ruta (el escáner lo pasa al elegir el reto). */
let mockTipoRuta: string | undefined;
/** Tipo del reto de cada intento, por id de intento. */
const mockTipoDeIntento = new Map<string, string>();
let mockIntentos: { id: string; resultado: ResultadoIntento; enCurso: boolean }[] = [];
let mockSellado = false;
const mockBack = jest.fn();
const mockCerrarIntento = jest.fn(async (id: string, cierre: { resultado: ResultadoIntento }) => {
  const intento = mockIntentos.find((i) => i.id === id && i.enCurso);
  if (!intento) return false;
  intento.resultado = cierre.resultado;
  intento.enCurso = false;
  return true;
});
const mockCompletarReto = jest.fn(async (input: { intentoId: string }) => {
  await mockCerrarIntento(input.intentoId, { resultado: 'SUPERADO' });
  mockSellado = true;
  return { kind: 'NEW_STAMP', stand: STAND, logros: [] };
});

// Objeto estable: uno nuevo en cada render recrearía los repositorios.
const mockDb = {};
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ standId: 's-tech', tipo: mockTipoRuta }),
  router: { canGoBack: () => true, back: () => mockBack(), replace: jest.fn() },
}));
jest.mock('../../src/lib/haptics', () => ({ toqueLigero: async () => undefined, playHaptic: jest.fn(async () => undefined) }));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
const mockSincronizar = jest.fn();
const mockPublish = jest.fn();
// En la app, `submitStandRating` guarda y llama a `sincronizar()` (GamificationProvider).
const mockSubmitStandRating = jest.fn(async (_input: { standId: string; score: number }) => {
  mockSincronizar();
});
// Avisos `HapticFeedbackRequested` publicados (Spec 13, US-13.7).
const avisosHapticos = () =>
  mockPublish.mock.calls.filter(([nombre]) => nombre === 'HapticFeedbackRequested').map(([, payload]) => payload);
jest.mock('../../src/providers/GamificationProvider', () => ({
  useGamification: () => ({
    bus: { publish: mockPublish, subscribe: () => () => undefined },
    sincronizar: mockSincronizar,
    useCases: { submitStandRating: mockSubmitStandRating },
  }),
}));
jest.mock('../../src/database/RetoRepository', () => ({
  RetoRepository: jest.fn().mockImplementation(() => ({
    getRetosDeStand: async () => [mockReto, mockOtroReto].filter((reto): reto is RetoStand => reto !== null),
    getIntentosDelStand: async () =>
      mockIntentos.map((i) => ({ tipo: mockTipoDeIntento.get(i.id) ?? mockReto?.tipo ?? 'MINIJUEGO', resultado: i.resultado })),
    iniciarIntento: async (inicio: { retoId: string }) => {
      const id = `intento-${mockIntentos.length + 1}`;
      const reto = [mockReto, mockOtroReto].find((r) => r?.id === inicio.retoId);
      if (reto) mockTipoDeIntento.set(id, reto.tipo);
      mockIntentos.push({ id, resultado: 'ABANDONADO', enCurso: true });
      return id;
    },
    cerrarIntento: mockCerrarIntento,
  })),
}));
jest.mock('../../src/database/StampRepository', () => ({
  StampRepository: jest.fn().mockImplementation(() => ({
    previewStamp: async () => (mockSellado ? { kind: 'ALREADY_STAMPED', stand: STAND } : { kind: 'CAN_STAMP', stand: STAND }),
    completarReto: mockCompletarReto,
  })),
}));
// El minijuego real usa una WebView: aquí basta con disparar sus avisos.
jest.mock('../../src/components/minijuegos/MinijuegoReto', () => {
  const { Pressable, Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return function MinijuegoSimulado(props: { onListo?(): void; onGameOver(n: number): void; onSalir(): void }) {
    return (
      <View>
        <Pressable accessibilityRole="button" accessibilityLabel="simular listo" onPress={() => props.onListo?.()}>
          <Text>listo</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="simular fin 50" onPress={() => props.onGameOver(50)}>
          <Text>fin</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="simular fin 10" onPress={() => props.onGameOver(10)}>
          <Text>fin</Text>
        </Pressable>
      </View>
    );
  };
});

const pulsar = (nombre: string) => fireEvent.press(screen.getByRole('button', { name: nombre }));

describe('[US-13.3] pantalla del reto del estand', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockReto = CUESTIONARIO;
    mockOtroReto = null;
    mockTipoRuta = undefined;
    mockTipoDeIntento.clear();
    mockIntentos = [];
    mockSellado = false;
    // Sin barajar: Fisher–Yates con azar ≈ 1 deja el orden original.
    jest.spyOn(Math, 'random').mockReturnValue(0.9999);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('muestra la condición y el número de intento antes de empezar', async () => {
    await render(<RetoStandScreen />);

    expect(await screen.findByText('Cuestionario de 2 preguntas: acierta al menos 2.')).toBeTruthy();
    expect(screen.getByText('Intento 1 de 1')).toBeTruthy();
    expect(mockIntentos).toHaveLength(0);
    const raiz = screen.container as unknown as HostNode;
    expect(findUnlabeledInteractive(raiz)).toEqual([]);
    expect(formatContrastIssues(findContrastIssues(raiz))).toEqual([]);
  });

  it('cuestionario superado: gasta el intento al empezar y consigue el sello', async () => {
    await render(<RetoStandScreen />);
    await screen.findByRole('button', { name: 'Empezar' });
    await pulsar('Empezar');

    expect(screen.getByText('Pregunta 1 de 2')).toBeTruthy();
    expect(mockIntentos).toEqual([{ id: 'intento-1', resultado: 'ABANDONADO', enCurso: true }]);
    await pulsar('4');
    await pulsar('Siguiente');
    await pulsar('Azul');
    await pulsar('Ver resultado');

    expect(await screen.findByText('¡Reto superado!')).toBeTruthy();
    expect(screen.getByText('Has acertado 2 de 2.')).toBeTruthy();
    expect(screen.getByText('Has conseguido el sello de Tech Solutions.')).toBeTruthy();
    // El sello se sube en cuanto hay red (Spec 12: el premio de salida lo cuenta en el servidor).
    expect(mockSincronizar).toHaveBeenCalledTimes(1);
    expect(mockCompletarReto).toHaveBeenCalledWith(
      expect.objectContaining({ intentoId: 'intento-1', standId: STAND.id, eventoId: EVENTO, aciertos: 2, puntuacion: null }),
    );
    // [US-13.7] Un solo aviso de sello nuevo.
    expect(avisosHapticos()).toEqual([expect.objectContaining({ v: 1, kind: 'STAMP_SUCCESS' })]);
    // [US-17.5] Y su aviso flotante.
    const recompensas = mockPublish.mock.calls.filter(([nombre]) => nombre === 'RecompensaConseguida').map(([, p]) => p);
    expect(recompensas).toEqual([expect.objectContaining({ tipo: 'SELLO', detalle: 'Tech Solutions' })]);
  });

  it('[US-14b.2] tras «¡Reto superado!» ofrece valorar el estand y sincroniza al valorar', async () => {
    await render(<RetoStandScreen />);
    await screen.findByRole('button', { name: 'Empezar' });
    await pulsar('Empezar');
    await pulsar('4');
    await pulsar('Siguiente');
    await pulsar('Azul');
    await pulsar('Ver resultado');

    expect(await screen.findByText('¿Qué te ha parecido este estand?')).toBeTruthy();
    await pulsar('4 estrellas');
    await pulsar('Enviar');

    expect(mockSubmitStandRating).toHaveBeenCalledWith(
      expect.objectContaining({ standId: STAND.id, eventoId: EVENTO, score: 4 }),
    );
    // Una por el sello y otra por la valoración.
    expect(mockSincronizar).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('¿Qué te ha parecido este estand?')).toBeNull();
    expect(screen.getByText('¡Reto superado!')).toBeTruthy();
  });

  it('[US-14b.2] «Ahora no» cierra la valoración sin guardarla', async () => {
    await render(<RetoStandScreen />);
    await screen.findByRole('button', { name: 'Empezar' });
    await pulsar('Empezar');
    await pulsar('4');
    await pulsar('Siguiente');
    await pulsar('Azul');
    await pulsar('Ver resultado');

    await screen.findByText('¿Qué te ha parecido este estand?');
    await pulsar('Ahora no');

    expect(screen.queryByText('¿Qué te ha parecido este estand?')).toBeNull();
    expect(mockSubmitStandRating).not.toHaveBeenCalled();
  });

  it('[US-13.7] reto superado con el estand ya sellado (carrera) no anuncia el sello', async () => {
    mockCompletarReto.mockImplementationOnce(async (input: { intentoId: string }) => {
      await mockCerrarIntento(input.intentoId, { resultado: 'SUPERADO' });
      return { kind: 'ALREADY_STAMPED', stand: STAND, logros: [] };
    });
    await render(<RetoStandScreen />);
    await screen.findByRole('button', { name: 'Empezar' });
    await pulsar('Empezar');
    await pulsar('4');
    await pulsar('Siguiente');
    await pulsar('Azul');
    await pulsar('Ver resultado');

    expect(await screen.findByText('¡Reto superado!')).toBeTruthy();
    expect(avisosHapticos()).toEqual([]);
    // Ya estaba sellado: no se ofrece valorarlo otra vez.
    expect(screen.queryByText('¿Qué te ha parecido este estand?')).toBeNull();
  });

  it('[US-17.2] cuestionario fallado: cierra su único intento y no ofrece jugar otra vez', async () => {
    await render(<RetoStandScreen />);
    await screen.findByRole('button', { name: 'Empezar' });
    await pulsar('Empezar');
    await pulsar('3');
    await pulsar('Siguiente');
    await pulsar('Azul');
    await pulsar('Ver resultado');

    expect(await screen.findByText('Reto no superado')).toBeTruthy();
    expect(avisosHapticos()).toEqual([]);
    expect(screen.getByText('Has acertado 1 de 2. Necesitabas 2.')).toBeTruthy();
    expect(screen.getByText('Has agotado el intento de este reto.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Jugar otra vez' })).toBeNull();
    expect(mockIntentos).toEqual([{ id: 'intento-1', resultado: 'FALLADO', enCurso: false }]);
    expect(mockCompletarReto).not.toHaveBeenCalled();
  });

  it('[US-17.2] con quiz y juego, el elegido avisa de que bloquea el otro', async () => {
    mockOtroReto = MINIJUEGO;
    mockTipoRuta = 'MINIJUEGO';
    await render(<RetoStandScreen />);

    expect(await screen.findByText('Minijuego Caída: consigue al menos 40 puntos.')).toBeTruthy();
    expect(screen.getByText('Intento 1 de 3')).toBeTruthy();
    expect(screen.getByText('Si empiezas este reto, no podrás jugar el otro de este estand.')).toBeTruthy();
  });

  it('[US-17.2] tras empezar el quiz, abrir el juego por la ruta no deja jugarlo', async () => {
    mockOtroReto = MINIJUEGO;
    mockTipoRuta = 'MINIJUEGO';
    mockIntentos = [{ id: 'i-quiz', resultado: 'FALLADO', enCurso: false }];
    mockTipoDeIntento.set('i-quiz', 'CUESTIONARIO');
    await render(<RetoStandScreen />);

    expect(await screen.findByText('Reto agotado')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Empezar' })).toBeNull();
  });

  it('[US-17.3] cada respuesta muestra si es correcta y no avanza hasta «Siguiente»', async () => {
    await render(<RetoStandScreen />);
    await screen.findByRole('button', { name: 'Empezar' });
    await pulsar('Empezar');

    await pulsar('3');
    expect(screen.getByText('Incorrecto')).toBeTruthy();
    expect(screen.getByRole('button', { name: '4, respuesta correcta' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '3, tu respuesta, incorrecta' })).toBeTruthy();
    expect(screen.getByText('Pregunta 1 de 2')).toBeTruthy();
    // Un segundo toque durante la revisión no cambia la respuesta.
    await fireEvent.press(screen.getByTestId('opcion-1'));
    expect(screen.getByText('Incorrecto')).toBeTruthy();

    await pulsar('Siguiente');
    expect(screen.getByText('Pregunta 2 de 2')).toBeTruthy();
    await pulsar('Azul');
    expect(screen.getByText('¡Correcto!')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ver resultado' })).toBeTruthy();
    expect(mockCompletarReto).not.toHaveBeenCalled();
  });

  it('[US-13.4] salir a mitad gasta el intento como ABANDONADO', async () => {
    await render(<RetoStandScreen />);
    await screen.findByRole('button', { name: 'Empezar' });
    await pulsar('Empezar');
    await pulsar('Salir del reto. Gasta el intento');

    expect(mockIntentos).toEqual([{ id: 'intento-1', resultado: 'ABANDONADO', enCurso: false }]);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('al agotarse el tiempo de una pregunta cuenta como fallada', async () => {
    jest.useFakeTimers();
    mockReto = { ...CUESTIONARIO, preguntas: [CUESTIONARIO.preguntas[0]], aciertosMinimos: 1, segundosPorPregunta: 5 } as RetoStand;
    await render(<RetoStandScreen />);
    await screen.findByRole('button', { name: 'Empezar' });
    await pulsar('Empezar');
    expect(screen.getByText('⏱ 5 s')).toBeTruthy();

    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }

    // [US-17.3] El tiempo agotado se revisa antes de ver el resultado.
    expect(await screen.findByText('Se acabó el tiempo')).toBeTruthy();
    expect(screen.queryByText(/⏱/)).toBeNull();
    await pulsar('Ver resultado');
    expect(await screen.findByText('Reto no superado')).toBeTruthy();
    expect(screen.getByText('Has acertado 0 de 1. Necesitabas 1.')).toBeTruthy();
  });

  it('[US-13.4] minijuego: el intento solo cuenta cuando el juego está listo', async () => {
    mockReto = MINIJUEGO;
    await render(<RetoStandScreen />);
    expect(await screen.findByText('Minijuego Caída: consigue al menos 40 puntos.')).toBeTruthy();
    await pulsar('Empezar');
    expect(mockIntentos).toHaveLength(0);

    await pulsar('simular listo');
    expect(mockIntentos).toHaveLength(1);
    await pulsar('simular fin 50');

    expect(await screen.findByText('¡Reto superado!')).toBeTruthy();
    expect(mockCompletarReto).toHaveBeenCalledWith(expect.objectContaining({ puntuacion: 50, aciertos: null }));
  });

  it('minijuego por debajo de la puntuación mínima no se supera y deja jugar otra vez', async () => {
    mockReto = MINIJUEGO;
    await render(<RetoStandScreen />);
    await screen.findByRole('button', { name: 'Empezar' });
    await pulsar('Empezar');
    await pulsar('simular listo');
    await pulsar('simular fin 10');

    expect(await screen.findByText('Has conseguido 10 puntos. Necesitabas 40.')).toBeTruthy();
    expect(screen.getByText('Te quedan 2 intentos.')).toBeTruthy();
    expect(mockIntentos[0]).toEqual({ id: 'intento-1', resultado: 'FALLADO', enCurso: false });

    await pulsar('Jugar otra vez');
    expect(await screen.findByText('Intento 2 de 3')).toBeTruthy();
  });

  it('[US-13.4] con los 3 intentos del juego gastados no deja jugar', async () => {
    mockReto = MINIJUEGO;
    mockIntentos = ['FALLADO', 'ABANDONADO', 'FALLADO'].map((resultado, i) => ({
      id: `i${i}`,
      resultado: resultado as ResultadoIntento,
      enCurso: false,
    }));
    await render(<RetoStandScreen />);

    expect(await screen.findByText('Reto agotado')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Empezar' })).toBeNull();
  });

  it('un estand ya sellado no abre el reto', async () => {
    mockSellado = true;
    await render(<RetoStandScreen />);

    expect(await screen.findByText('Ya tenías este sello')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Empezar' })).toBeNull();
    expect(avisosHapticos()).toEqual([]);
  });
});
