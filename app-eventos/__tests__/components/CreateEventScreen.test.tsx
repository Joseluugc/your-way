import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import CreateEventScreen from '../../src/screens/CreateEventScreen';
import { getEventosDelOrganizador, insertEvent } from '../../src/database/eventQueries';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import { showMessage } from '../../src/utils/dialogs';

const mockRequestSync = jest.fn();
const mockLaunchImageLibraryAsync = jest.fn<
  (...args: unknown[]) => Promise<{
    canceled: boolean;
    assets: Array<{ uri: string; mimeType: string; fileSize: number }>;
  }>
>();
const mockRequestMediaLibraryPermissionsAsync = jest.fn<
  () => Promise<{ granted: boolean }>
>();
const IRENE: PerfilActivo = {
  id: 'd1000000-0000-4000-8000-000000000011',
  nombre: 'Irene Vargas',
  email: 'irene.vargas@yourway.demo',
  rol: 'ADMIN',
  evento: null,
};
let mockPerfil: PerfilActivo | null = IRENE;

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => ({}) }));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: () => mockRequestMediaLibraryPermissionsAsync(),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchImageLibraryAsync(...args),
}));
jest.mock('../../src/database/eventMapFileStorage', () => ({
  eventMapFileStorage: { copyToDocuments: jest.fn(), delete: jest.fn() },
}));
jest.mock('../../src/providers/SyncProvider', () => ({
  useSync: () => ({ requestSync: mockRequestSync }),
}));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
jest.mock('../../src/utils/dialogs', () => ({ showMessage: jest.fn() }));
jest.mock('../../src/database/eventQueries', () => ({
  insertEvent: jest.fn(async () => undefined),
  getEventos: jest.fn(async () => []),
  getEventosDelOrganizador: jest.fn(async () => []),
  generateEventId: () => 'e0000000-0000-4000-8000-0000000000aa',
}));
// Bytes aleatorios de Node en lugar del módulo nativo de expo-crypto.
jest.mock('../../src/lib/bytesAleatorios', () => ({
  bytesAleatorios: (cantidad: number) => require('node:crypto').randomBytes(cantidad),
}));
// El selector nativo no existe en Jest: el campo se sustituye por una entrada de texto
// que recibe una fecha ISO y la entrega como `Date`, igual que el selector real.
jest.mock('../../src/components/DateTimeField', () => {
  const { TextInput } = require('react-native');
  return function MockDateTimeField(props: { label: string; onChange: (value: Date) => void }) {
    return (
      <TextInput
        accessibilityLabel={props.label}
        onChangeText={(text: string) => props.onChange(new Date(text))}
      />
    );
  };
});

const mockedInsertEvent = jest.mocked(insertEvent);
const mockedShowMessage = jest.mocked(showMessage);
const mockedEventosDelOrganizador = jest.mocked(getEventosDelOrganizador);
const CODIGO = expect.stringMatching(/^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{6}$/);

async function fillRequiredFields() {
  await fireEvent.changeText(screen.getByPlaceholderText('Ej. Conferencia Tech'), '  Charla QA  ');
  await fireEvent.changeText(screen.getByPlaceholderText('Ej. Auditorio Principal'), ' Sala 2 ');
  await fireEvent.changeText(screen.getByLabelText('Aforo global, obligatorio'), '500');
}

const save = () => fireEvent.press(screen.getByText('Guardar Evento'));
const setField = (label: string, date: Date) =>
  fireEvent.changeText(screen.getByLabelText(label), date.toISOString());

describe('[US-07.1] CreateEventScreen: validación del formulario', () => {
  beforeAll(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterAll(() => {
    jest.restoreAllMocks();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    mockPerfil = IRENE;
    mockRequestMediaLibraryPermissionsAsync.mockResolvedValue({ granted: true });
  });

  it('[US-07.1] sin título ni ubicación no guarda y avisa de campos incompletos', async () => {
    await render(<CreateEventScreen />);
    await save();

    await waitFor(() =>
      expect(mockedShowMessage).toHaveBeenCalledWith('Campos incompletos', expect.any(String)),
    );
    expect(mockedInsertEvent).not.toHaveBeenCalled();
  });

  it('[US-07.1] un título o una ubicación solo con espacios cuentan como vacíos', async () => {
    await render(<CreateEventScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText('Ej. Conferencia Tech'), '   ');
    await fireEvent.changeText(screen.getByPlaceholderText('Ej. Auditorio Principal'), 'Sala 2');
    await save();

    await waitFor(() =>
      expect(mockedShowMessage).toHaveBeenCalledWith('Campos incompletos', expect.any(String)),
    );
    expect(mockedInsertEvent).not.toHaveBeenCalled();
  });

  it('[US-07.1] rechaza una hora de fin anterior a la de inicio', async () => {
    await render(<CreateEventScreen />);
    await fillRequiredFields();
    await setField('Hora de fin *', new Date(2026, 10, 15, 9, 0));
    await save();

    await waitFor(() =>
      expect(mockedShowMessage).toHaveBeenCalledWith('Error de horario', expect.any(String)),
    );
    expect(mockedInsertEvent).not.toHaveBeenCalled();
  });

  it('[US-07.1] rechaza un evento que empieza y termina a la misma hora', async () => {
    await render(<CreateEventScreen />);
    await fillRequiredFields();
    await setField('Hora de fin *', new Date(2026, 10, 15, 10, 0));
    await save();

    await waitFor(() =>
      expect(mockedShowMessage).toHaveBeenCalledWith('Error de horario', expect.any(String)),
    );
    expect(mockedInsertEvent).not.toHaveBeenCalled();
  });

  it('[US-07.1] rechaza una fecha de fin anterior a la de inicio', async () => {
    await render(<CreateEventScreen />);
    await fillRequiredFields();
    await setField('Fecha de fin *', new Date(2026, 10, 14));
    await save();

    await waitFor(() =>
      expect(mockedShowMessage).toHaveBeenCalledWith('Error de horario', expect.any(String)),
    );
    expect(mockedInsertEvent).not.toHaveBeenCalled();
  });

  it('[US-11.1] propone hoy de 10:00 a 12:00 por defecto', async () => {
    await render(<CreateEventScreen />);
    await fillRequiredFields();
    await save();

    await waitFor(() => expect(mockedInsertEvent).toHaveBeenCalled());
    const hoy = new Date();
    const [, guardado] = mockedInsertEvent.mock.calls[0];
    expect(guardado.fecha_inicio).toBe(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), 10, 0).toISOString());
    expect(guardado.fecha_fin).toBe(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), 12, 0).toISOString());
  });

  it('[US-07.1] guarda un evento válido, pide sincronizar y cierra el formulario', async () => {
    const onClose = jest.fn();
    await render(<CreateEventScreen onClose={onClose} />);
    await fillRequiredFields();
    await setField('Fecha de inicio *', new Date(2026, 10, 15));
    await setField('Fecha de fin *', new Date(2026, 10, 16));
    await setField('Hora de fin *', new Date(2026, 10, 16, 9, 30));
    await save();

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mockedInsertEvent).toHaveBeenCalledWith(
      expect.anything(),
      {
        id: 'e0000000-0000-4000-8000-0000000000aa',
        titulo: 'Charla QA',
        fecha_inicio: new Date(2026, 10, 15, 10, 0).toISOString(),
        fecha_fin: new Date(2026, 10, 16, 9, 30).toISOString(),
        ubicacion: 'Sala 2',
        descripcion: null,
        codigo: CODIGO,
        codigo_staff: CODIGO,
        organizador_id: IRENE.id,
        aforo_global: 500,
      },
    );
    const [, guardado] = mockedInsertEvent.mock.calls[0];
    expect(guardado.codigo).not.toBe(guardado.codigo_staff);
    expect(mockRequestSync).toHaveBeenCalledTimes(1);
    expect(mockedShowMessage).toHaveBeenCalledWith('Éxito', 'Evento guardado correctamente.');
  });

  it('[US-07.1] une los saltos de línea de la descripción con guiones', async () => {
    await render(<CreateEventScreen />);
    await fillRequiredFields();
    await fireEvent.changeText(screen.getByPlaceholderText('Añade detalles...'), 'Línea 1\n\nLínea 2');
    await save();

    await waitFor(() => expect(mockedInsertEvent).toHaveBeenCalled());
    expect(mockedInsertEvent.mock.calls[0][1].descripcion).toBe('Línea 1 - Línea 2');
  });

  it('[US-07.1] si falla el guardado avisa del error y no cierra el formulario', async () => {
    mockedInsertEvent.mockRejectedValueOnce(new Error('disco lleno'));
    const onClose = jest.fn();
    await render(<CreateEventScreen onClose={onClose} />);
    await fillRequiredFields();
    await save();

    await waitFor(() => expect(mockedShowMessage).toHaveBeenCalledWith('Error', expect.any(String)));
    expect(onClose).not.toHaveBeenCalled();
    expect(mockRequestSync).not.toHaveBeenCalled();
  });

  it('valida el aforo global inline y no intenta guardar un valor decimal', async () => {
    await render(<CreateEventScreen />);
    await fillRequiredFields();
    await fireEvent.changeText(screen.getByLabelText('Aforo global, obligatorio'), '12.5');
    await save();

    expect(await screen.findByText('El aforo global debe ser un número entero.')).toBeTruthy();
    expect(mockedInsertEvent).not.toHaveBeenCalled();
  });

  it('permite seleccionar una imagen, previsualizarla y quitarla antes de guardar', async () => {
    mockLaunchImageLibraryAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///cache/mapa.png', mimeType: 'image/png', fileSize: 1024 }],
    });
    await render(<CreateEventScreen />);
    await fireEvent.press(screen.getByLabelText('Seleccionar plano del recinto'));

    expect(await screen.findByLabelText('Vista previa del plano del recinto')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Quitar plano seleccionado'));
    expect(screen.queryByLabelText('Vista previa del plano del recinto')).toBeNull();
    expect(screen.getByLabelText('Seleccionar plano del recinto')).toBeTruthy();
    expect(mockRequestMediaLibraryPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('informa si se deniega el permiso de galería y no abre el selector', async () => {
    mockRequestMediaLibraryPermissionsAsync.mockResolvedValueOnce({ granted: false });
    await render(<CreateEventScreen />);
    await fireEvent.press(screen.getByLabelText('Seleccionar plano del recinto'));

    expect(await screen.findByText(
      'Se necesita permiso para acceder a la galería y seleccionar el plano del recinto.',
    )).toBeTruthy();
    expect(mockLaunchImageLibraryAsync).not.toHaveBeenCalled();
  });

  it('incluye la imagen elegida y el aforo en la creación local', async () => {
    mockLaunchImageLibraryAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///cache/mapa.png', mimeType: 'image/png', fileSize: 1024 }],
    });
    await render(<CreateEventScreen />);
    await fillRequiredFields();
    await fireEvent.press(screen.getByLabelText('Seleccionar plano del recinto'));
    await screen.findByLabelText('Vista previa del plano del recinto');
    await setField('Fecha de inicio *', new Date(2026, 10, 15));
    await setField('Fecha de fin *', new Date(2026, 10, 16));
    await setField('Hora de fin *', new Date(2026, 10, 16, 9, 30));
    await save();

    await waitFor(() => expect(mockedInsertEvent).toHaveBeenCalled());
    expect(mockedInsertEvent.mock.calls[0][1].aforo_global).toBe(500);
    expect(mockedInsertEvent.mock.calls[0][2]).toMatchObject({
      uri: 'file:///cache/mapa.png',
      mimeType: 'image/png',
      sizeBytes: 1024,
    });
    expect(mockedInsertEvent.mock.calls[0][3]).toBeDefined();
  });

  it('[US-09b.1] con un evento activo avisa "Finaliza tu evento actual antes de crear otro" y no crea nada', async () => {
    mockedEventosDelOrganizador.mockResolvedValueOnce([{ finalizado_at: null, deleted_at: null }]);
    await render(<CreateEventScreen />);
    await fillRequiredFields();
    await save();

    await waitFor(() =>
      expect(mockedShowMessage).toHaveBeenCalledWith(
        'Evento activo',
        'Finaliza tu evento actual antes de crear otro',
      ),
    );
    expect(mockedEventosDelOrganizador).toHaveBeenCalledWith(expect.anything(), IRENE.id);
    expect(mockedInsertEvent).not.toHaveBeenCalled();
  });

  it('[US-09b.1] con su evento anterior finalizado puede crear otro', async () => {
    mockedEventosDelOrganizador.mockResolvedValueOnce([
      { finalizado_at: '2026-11-30T10:00:00.000Z', deleted_at: null },
    ]);
    await render(<CreateEventScreen />);
    await fillRequiredFields();
    await save();

    await waitFor(() => expect(mockedInsertEvent).toHaveBeenCalledTimes(1));
  });

  it('[US-09b.1] un USER no crea eventos', async () => {
    mockPerfil = { ...IRENE, rol: 'USER' };
    await render(<CreateEventScreen />);
    await fillRequiredFields();
    await save();

    await waitFor(() => expect(mockedShowMessage).toHaveBeenCalledWith('Sin permiso', expect.any(String)));
    expect(mockedInsertEvent).not.toHaveBeenCalled();
  });
});
