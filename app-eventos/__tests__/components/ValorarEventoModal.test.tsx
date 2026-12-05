import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import ValorarEventoModal from '../../src/components/ValorarEventoModal';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import { EventRatingError } from '../../src/domain/gamification/eventRating';
import type { SubmitEventRatingInput } from '../../src/domain/gamification/submitEventRating';
import { findContrastIssues, findUnlabeledInteractive, type HostNode } from '../helpers/accessibilityAudit';

const EVENTO = { id: 'evento-demo', titulo: 'Feria Tech', rol: 'ATTENDEE' as const };

let mockPerfil: PerfilActivo | null = null;
const mockSubmit = jest.fn<(input: SubmitEventRatingInput) => Promise<unknown>>();

// El modal importa `useValoracionEvento.ts`, que usa expo-sqlite (el formulario no lo necesita).
jest.mock('expo-sqlite', () => ({
  useSQLiteContext: () => ({}),
  addDatabaseChangeListener: () => ({ remove: () => undefined }),
}));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
jest.mock('../../src/providers/GamificationProvider', () => ({
  useGamification: () => ({ useCases: { submitEventRating: mockSubmit } }),
}));

const enviarBoton = () => screen.getByRole('button', { name: 'Enviar' });

describe('[US-14b.5] ValorarEventoModal', () => {
  beforeEach(() => {
    mockPerfil = { id: 'u-ana', nombre: 'Ana', email: 'ana@ejemplo.com', rol: 'USER', evento: EVENTO };
    mockSubmit.mockReset();
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  });

  it('muestra el título, el contador a 0 y «Enviar» desactivado sin estrella', async () => {
    await render(<ValorarEventoModal evento={EVENTO} onCerrar={() => undefined} />);

    expect(screen.getByText('Valora Feria Tech')).toBeTruthy();
    expect(screen.getByText('0/500')).toBeTruthy();
    expect(enviarBoton().props.accessibilityState.disabled).toBe(true);
  });

  it('[US-14b.7] el contador cuenta los caracteres y se anuncia como «N de 500 caracteres»', async () => {
    await render(<ValorarEventoModal evento={EVENTO} onCerrar={() => undefined} />);

    await fireEvent.changeText(screen.getByLabelText('Comentario opcional'), '  Muy bien 👍  ');

    expect(screen.getByText('10/500')).toBeTruthy();
    const contador = screen.getByLabelText('10 de 500 caracteres');
    expect(contador.props.accessibilityLiveRegion).toBe('polite');
  });

  it('[US-14b.7] anuncia el contador al pasar de 500 caracteres y al volver a quedar por debajo', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    await render(<ValorarEventoModal evento={EVENTO} onCerrar={() => undefined} />);
    const campo = screen.getByLabelText('Comentario opcional');

    await fireEvent.changeText(campo, 'a'.repeat(499));
    await fireEvent.changeText(campo, 'a'.repeat(500));
    expect(announce).not.toHaveBeenCalled(); // por debajo del límite no se anuncia cada letra

    await fireEvent.changeText(campo, 'a'.repeat(501));
    await fireEvent.changeText(campo, 'a'.repeat(502));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith(
      '501 de 500 caracteres. El comentario no puede superar los 500 caracteres.',
    );

    await fireEvent.changeText(campo, 'a'.repeat(500));
    expect(announce).toHaveBeenCalledTimes(2);
    expect(announce).toHaveBeenLastCalledWith('500 de 500 caracteres');
  });

  it('con 501 caracteres no se puede enviar y se avisa con texto', async () => {
    await render(<ValorarEventoModal evento={EVENTO} onCerrar={() => undefined} />);

    await fireEvent.press(screen.getByRole('button', { name: '4 estrellas' }));
    await fireEvent.changeText(screen.getByLabelText('Comentario opcional'), 'a'.repeat(501));

    expect(screen.getByText('501/500')).toBeTruthy();
    expect(screen.getByText('El comentario no puede superar los 500 caracteres.')).toBeTruthy();
    expect(enviarBoton().props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(enviarBoton());
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('al enviar guarda con submitEventRating y se cierra', async () => {
    mockSubmit.mockResolvedValue({});
    const onCerrar = jest.fn();
    await render(<ValorarEventoModal evento={EVENTO} onCerrar={onCerrar} />);

    await fireEvent.press(screen.getByRole('button', { name: '5 estrellas' }));
    await fireEvent.changeText(screen.getByLabelText('Comentario opcional'), 'Genial');
    await fireEvent.press(enviarBoton());

    expect(mockSubmit).toHaveBeenCalledWith({
      userId: 'u-ana',
      eventoId: 'evento-demo',
      rol: 'ATTENDEE',
      score: 5,
      comment: 'Genial',
    });
    expect(onCerrar).toHaveBeenCalledTimes(1);
  });

  it('ante un EventRatingError muestra su mensaje como texto y no se cierra', async () => {
    mockSubmit.mockRejectedValue(new EventRatingError('ALREADY_RATED'));
    const onCerrar = jest.fn();
    await render(<ValorarEventoModal evento={EVENTO} onCerrar={onCerrar} />);

    await fireEvent.press(screen.getByRole('button', { name: '3 estrellas' }));
    await fireEvent.press(enviarBoton());

    expect(await screen.findByText('Ya has valorado este evento y la valoración no se puede cambiar.')).toBeTruthy();
    expect(onCerrar).not.toHaveBeenCalled();
  });

  it('«Ahora no» cierra sin guardar', async () => {
    const onCerrar = jest.fn();
    await render(<ValorarEventoModal evento={EVENTO} onCerrar={onCerrar} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Ahora no' }));

    expect(onCerrar).toHaveBeenCalledTimes(1);
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('[US-06.3] pasa la auditoría de etiquetas y contraste, también con el aviso de longitud', async () => {
    await render(<ValorarEventoModal evento={EVENTO} onCerrar={() => undefined} />);
    await fireEvent.changeText(screen.getByLabelText('Comentario opcional'), 'a'.repeat(501));

    const raiz = screen.container as unknown as HostNode;
    expect(findUnlabeledInteractive(raiz)).toEqual([]);
    expect(findContrastIssues(raiz)).toEqual([]);
  });
});
