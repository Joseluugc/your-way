import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import ValorarStandModal from '../../src/components/ValorarStandModal';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import { RatingError } from '../../src/domain/gamification/rating';
import type { SubmitStandRatingInput } from '../../src/domain/gamification/submitStandRating';

const EVENTO = 'evento-demo';
const ANA = 'u-ana';
const STAND = { id: 's-cafe', name: 'Estand Café' };

let mockPerfil: PerfilActivo | null = null;
const mockSubmit = jest.fn<(input: SubmitStandRatingInput) => Promise<unknown>>();

jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
jest.mock('../../src/providers/GamificationProvider', () => ({
  useGamification: () => ({ useCases: { submitStandRating: mockSubmit } }),
}));

describe('[US-14b.2] ValorarStandModal', () => {
  beforeEach(() => {
    mockPerfil = {
      id: ANA,
      nombre: 'Ana',
      email: 'ana@ejemplo.com',
      rol: 'USER',
      evento: { id: EVENTO, titulo: 'Demo', rol: 'ATTENDEE' },
    };
    mockSubmit.mockReset();
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  });

  it('muestra el nombre del stand y «Enviar» desactivado sin estrella elegida', async () => {
    await render(<ValorarStandModal stand={STAND} onCerrar={() => undefined} />);

    expect(screen.getByText('Estand Café')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enviar' }).props.accessibilityState.disabled).toBe(true);
  });

  it('«Ahora no» cierra sin guardar nada', async () => {
    const onCerrar = jest.fn();
    await render(<ValorarStandModal stand={STAND} onCerrar={onCerrar} />);

    await fireEvent.press(screen.getByRole('button', { name: '3 estrellas' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Ahora no' }));

    expect(onCerrar).toHaveBeenCalledTimes(1);
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('al enviar guarda con submitStandRating y se cierra', async () => {
    mockSubmit.mockResolvedValue({});
    const onCerrar = jest.fn();
    await render(<ValorarStandModal stand={STAND} onCerrar={onCerrar} />);

    await fireEvent.press(screen.getByRole('button', { name: '4 estrellas' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar' }));

    expect(mockSubmit).toHaveBeenCalledWith({ userId: ANA, eventoId: EVENTO, standId: 's-cafe', score: 4 });
    expect(onCerrar).toHaveBeenCalledTimes(1);
  });

  it('ante un RatingError muestra su mensaje como texto y no se cierra', async () => {
    mockSubmit.mockRejectedValue(new RatingError('ALREADY_RATED'));
    const onCerrar = jest.fn();
    await render(<ValorarStandModal stand={STAND} onCerrar={onCerrar} />);

    await fireEvent.press(screen.getByRole('button', { name: '5 estrellas' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar' }));

    expect(
      await screen.findByText('Este estand ya está valorado y la valoración no se puede cambiar.'),
    ).toBeTruthy();
    expect(onCerrar).not.toHaveBeenCalled();
  });

  it('ante otro error muestra un mensaje genérico', async () => {
    mockSubmit.mockRejectedValue(new Error('disco lleno'));
    await render(<ValorarStandModal stand={STAND} onCerrar={() => undefined} />);

    await fireEvent.press(screen.getByRole('button', { name: '2 estrellas' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar' }));

    expect(await screen.findByText('No se pudo guardar la valoración. Inténtalo de nuevo.')).toBeTruthy();
  });

  it('con stand null no muestra el formulario', async () => {
    await render(<ValorarStandModal stand={null} onCerrar={() => undefined} />);

    expect(screen.queryByRole('button', { name: 'Enviar' })).toBeNull();
  });
});
