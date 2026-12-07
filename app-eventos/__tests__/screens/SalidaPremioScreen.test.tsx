import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import type { ConsultaPremio, ResultadoEntregaPremio } from '../../src/domain/gamification/premios';
import SalidaPremioScreen from '../../src/screens/SalidaPremioScreen';
import { createAppDatabase } from '../helpers/appDatabase';

/**
 * Escaneo de salida (Spec 12, US-12.7): lectura real contra SQLite (nfc_tags y users) con un
 * lector simulado; las RPC de premios se simulan.
 */
const EVENTO = 'evento-feria';
const ANA = 'd1000000-0000-4000-8000-000000000001';
const STAFF: PerfilActivo = {
  id: 'staff-1',
  nombre: 'Diego',
  email: 'd@t.com',
  rol: 'USER',
  evento: { id: EVENTO, titulo: 'Feria', rol: 'STAFF' },
};
const ATTENDEE: PerfilActivo = { ...STAFF, evento: { id: EVENTO, titulo: 'Feria', rol: 'ATTENDEE' } };

let mockDb: unknown = null;
let mockPerfil: PerfilActivo = STAFF;
let mockConectado = true;
let mockUid = '04:A1:00:00:00:01';
const mockConsultar = jest.fn<(e: string, u: string) => Promise<ConsultaPremio>>();
const mockEntregar = jest.fn<(e: string, u: string) => Promise<ResultadoEntregaPremio>>();

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({ router: { canGoBack: () => true, back: jest.fn(), replace: jest.fn() } }));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
jest.mock('../../src/hooks/useConexion', () => ({ useConexion: () => mockConectado }));
jest.mock('../../src/hooks/useEventos', () => ({
  useEventos: () => ({
    eventos: [{ id: EVENTO, organizador_id: 'admin-1', finalizado_at: null, deleted_at: null }],
  }),
}));
jest.mock('../../src/providers/NfcReaderProvider', () => ({
  useNfcReader: () => ({
    reader: {
      // Pulsera demo sin registro p1: la salida la resuelve por el `nfc_tags` del evento (Spec 15).
      readTag: async () => ({
        uid: mockUid,
        source: 'SIMULATED',
        techTypes: [],
        ndefTexts: [],
        pulsera: { ok: false, motivo: 'UNKNOWN_RECORD' },
      }),
      cancel: async () => undefined,
    },
  }),
}));
jest.mock('../../src/sync/supabasePremios', () => ({
  premiosRemotos: {
    consultar: (e: string, u: string) => mockConsultar(e, u),
    entregar: (e: string, u: string) => mockEntregar(e, u),
  },
}));

describe('[US-12.7] escaneo de salida y entrega del premio', () => {
  let temp: Awaited<ReturnType<typeof createAppDatabase>>;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPerfil = STAFF;
    mockConectado = true;
    mockUid = '04:A1:00:00:00:01';
    temp = await createAppDatabase();
    temp.sqlite.exec(`
      INSERT INTO users (id, name, email, role, evento_id) VALUES ('${ANA}', 'Ana Gómez', 'ana@t.com', 'ATTENDEE', '${EVENTO}');
      INSERT INTO nfc_tags (uid, type, user_id, evento_id) VALUES ('04:A1:00:00:00:01', 'USER_WRISTBAND', '${ANA}', '${EVENTO}');
    `);
    mockDb = temp.database;
    mockConsultar.mockResolvedValue({
      resultado: 'consulta', porcentaje: 66, sellados: 2, total: 3, premio: 'Taza', entrega: null,
    });
  });

  afterEach(() => temp.cleanup());

  const escanear = async () => {
    await render(<SalidaPremioScreen />);
    fireEvent.press(screen.getByRole('button', { name: 'Escanear pulsera' }));
    expect(await screen.findByText('Ana Gómez')).toBeOnTheScreen();
  };

  it('muestra nombre, porcentaje y premio, y entrega con el resultado del servidor', async () => {
    mockEntregar.mockResolvedValue({ resultado: 'entregado', premio: 'Taza', porcentaje: 66 });
    await escanear();

    expect(await screen.findByText('Le corresponde: Taza')).toBeOnTheScreen();
    expect(screen.getByText('66 % completado (2 de 3 stands).')).toBeOnTheScreen();
    expect(mockConsultar).toHaveBeenCalledWith(EVENTO, ANA);

    fireEvent.press(screen.getByRole('button', { name: 'Entregar premio' }));
    expect(await screen.findByText('Premio entregado')).toBeOnTheScreen();
    expect(screen.getByText('Taza (66 % completado).')).toBeOnTheScreen();
    expect(mockEntregar).toHaveBeenCalledWith(EVENTO, ANA);
    expect(screen.queryByRole('button', { name: 'Entregar premio' })).toBeNull();
  });

  it('si otro móvil entregó antes, muestra «Ya se entregó» con el premio', async () => {
    mockEntregar.mockResolvedValue({
      resultado: 'ya_entregado', premio: 'Taza', porcentaje: 66, entregadoAt: '2026-12-05T17:05:00.000Z',
    });
    await escanear();
    fireEvent.press(await screen.findByRole('button', { name: 'Entregar premio' }));
    expect(await screen.findByText(/^Ya se entregó: Taza, \d\d:\d\d$/)).toBeOnTheScreen();
  });

  it('sin tramo alcanzado muestra «Sin premio» y no deja entregar', async () => {
    mockConsultar.mockResolvedValue({
      resultado: 'consulta', porcentaje: 0, sellados: 0, total: 3, premio: null, entrega: null,
    });
    await escanear();
    expect(await screen.findByText('Sin premio')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Entregar premio' })).toBeNull();
  });

  it('sin conexión identifica la pulsera pero avisa y no consulta ni entrega', async () => {
    mockConectado = false;
    await escanear();
    expect(await screen.findByText('Necesitas conexión para entregar el premio')).toBeOnTheScreen();
    expect(mockConsultar).not.toHaveBeenCalled();
    expect(mockEntregar).not.toHaveBeenCalled();
  });

  it('una etiqueta que no es pulsera se explica con texto', async () => {
    mockUid = '04:FF:00:00:00:01';
    await render(<SalidaPremioScreen />);
    fireEvent.press(screen.getByRole('button', { name: 'Escanear pulsera' }));
    expect(await screen.findByText(/Pulsera sin vincular/)).toBeOnTheScreen();
  });

  it('un asistente no puede usar la pantalla', async () => {
    mockPerfil = ATTENDEE;
    await render(<SalidaPremioScreen />);
    expect(screen.getByText('Solo el staff del evento o el ADMIN organizador pueden entregar premios.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Escanear pulsera' })).toBeNull();
  });
});
