import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import ValorarEventoBloque from '../../src/components/ValorarEventoBloque';
import type { PerfilActivo, RolEvento } from '../../src/domain/auth/authTypes';
import type { EventRating } from '../../src/domain/gamification/ports';

const EVENTO = 'evento-demo';

let mockPerfil: PerfilActivo | null = null;
let mockEventos: { id: string; abierto_at: string | null; finalizado_at: string | null; deleted_at: string | null }[] = [];
let mockValoracion: EventRating | null = null;
let mockAlCambiar: ((evento: { tableName: string }) => void) | null = null;

const mockDb = {};
jest.mock('expo-sqlite', () => ({
  useSQLiteContext: () => mockDb,
  addDatabaseChangeListener: (listener: (evento: { tableName: string }) => void) => {
    mockAlCambiar = listener;
    return { remove: () => undefined };
  },
}));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
jest.mock('../../src/providers/GamificationProvider', () => ({
  useGamification: () => ({ useCases: { submitEventRating: jest.fn() } }),
}));
jest.mock('../../src/database/eventQueries', () => ({ getEventos: async () => mockEventos }));
jest.mock('../../src/database/GamificationRepository', () => ({
  GamificationRepository: jest.fn().mockImplementation(() => ({ getEventRating: async () => mockValoracion })),
}));

const conRol = (rol: RolEvento): PerfilActivo => ({
  id: 'u-ana',
  nombre: 'Ana',
  email: 'ana@ejemplo.com',
  rol: 'USER',
  evento: { id: EVENTO, titulo: 'Feria Tech', rol },
});

const ABIERTO = { id: EVENTO, abierto_at: '2026-12-05T09:00:00Z', finalizado_at: null, deleted_at: null };

/** Deja que se resuelvan las lecturas simuladas. */
const esperarLectura = () => act(async () => undefined);

describe('[US-14b.5] bloque «Valora el evento»', () => {
  beforeEach(() => {
    mockEventos = [ABIERTO];
    mockValoracion = null;
  });

  it.each<RolEvento>(['ATTENDEE', 'VIP', 'EXHIBITOR'])('con el evento abierto lo ve un %s', async (rol) => {
    mockPerfil = conRol(rol);
    await render(<ValorarEventoBloque />);

    expect(await screen.findByText('Valora el evento')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Valorar el evento' }));
    expect(screen.getByText('Valora Feria Tech')).toBeTruthy();
  });

  it('el STAFF no lo ve', async () => {
    mockPerfil = conRol('STAFF');
    await render(<ValorarEventoBloque />);
    await esperarLectura();

    expect(screen.queryByTestId('valorar-evento')).toBeNull();
  });

  it('el ADMIN (sin evento en el perfil) no lo ve', async () => {
    mockPerfil = { id: 'admin-1', nombre: 'Org', email: 'org@ejemplo.com', rol: 'ADMIN', evento: null };
    await render(<ValorarEventoBloque />);
    await esperarLectura();

    expect(screen.queryByTestId('valorar-evento')).toBeNull();
  });

  it('con el evento en preparación, finalizado o sin fila local no se muestra', async () => {
    mockPerfil = conRol('ATTENDEE');
    for (const eventos of [
      [{ ...ABIERTO, abierto_at: null }],
      [{ ...ABIERTO, finalizado_at: '2026-12-05T20:00:00Z' }],
      [],
    ]) {
      mockEventos = eventos;
      const vista = await render(<ValorarEventoBloque />);
      await esperarLectura();
      expect(screen.queryByTestId('valorar-evento')).toBeNull();
      await vista.unmount();
    }
  });

  it('tras valorar muestra las estrellas y el comentario enviados y no deja volver a valorar', async () => {
    mockPerfil = conRol('VIP');
    await render(<ValorarEventoBloque />);
    expect(await screen.findByText('Valora el evento')).toBeTruthy();

    mockValoracion = {
      id: 'er-1',
      evento_id: EVENTO,
      user_id: 'u-ana',
      stars: 4,
      comment: 'Muy bien organizado',
      created_at: '2026-12-05T18:00:00.000Z',
    };
    await act(async () => mockAlCambiar?.({ tableName: 'event_ratings' }));

    expect(await screen.findByText('Tu valoración del evento')).toBeTruthy();
    expect(screen.getByLabelText('4 de 5 estrellas')).toBeTruthy();
    expect(screen.getByText('Muy bien organizado')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Valorar el evento' })).toBeNull();
  });
});
