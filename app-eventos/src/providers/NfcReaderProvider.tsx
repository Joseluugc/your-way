import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import SimulatedNfcPicker from '../components/SimulatedNfcPicker';
import type { NfcReader, NfcReaderKind } from '../domain/nfc/nfcReader';
import { createAutoNfcReader } from '../nfc/AutoNfcReader';
import { createNfcManagerReader } from '../nfc/NfcManagerReader';
import { createSimulatedNfcReader } from '../nfc/SimulatedNfcReader';

interface NfcReaderContextValue {
  /** Lector único de la app: lo usan el escáner de sellos, las puertas y los leads. */
  reader: NfcReader;
  /** Adaptador en uso; `null` mientras se comprueba el hardware. */
  kind: NfcReaderKind | null;
  /** `true` en desarrollo: se puede usar el simulador. */
  simulationAvailable: boolean;
  forceSimulated: boolean;
  /** Solo desarrollo: usar el simulador aunque haya NFC (p. ej. sin etiquetas a mano). */
  setForceSimulated: (force: boolean) => void;
}

const NfcReaderContext = createContext<NfcReaderContextValue | null>(null);

/**
 * Crea el lector NFC de la app (TASK-21) y, si se usa el simulado, pinta el selector de
 * etiquetas. Debe ir dentro de `SQLiteProvider`: el selector lee `nfc_tags`.
 *
 * El simulado solo existe en desarrollo (`__DEV__`), para que en producción no se puedan
 * conseguir sellos ni accesos sin una etiqueta real.
 */
export function NfcReaderProvider({ children }: PropsWithChildren) {
  const simulationAvailable = __DEV__;
  const simulated = useMemo(() => createSimulatedNfcReader(), []);
  const reader = useMemo(
    () =>
      createAutoNfcReader({
        real: createNfcManagerReader(),
        simulated,
        allowSimulation: simulationAvailable,
      }),
    [simulated, simulationAvailable],
  );
  const [kind, setKind] = useState<NfcReaderKind | null>(null);
  const [forceSimulated, setForceSimulatedState] = useState(false);

  useEffect(() => {
    let active = true;
    void reader.resolveKind().then((resolved) => {
      if (active) setKind(resolved);
    });
    return () => {
      active = false;
    };
  }, [reader, forceSimulated]);

  const setForceSimulated = useCallback(
    (force: boolean) => {
      setKind(null);
      void reader.setForceSimulated(force).then(() => setForceSimulatedState(force));
    },
    [reader],
  );

  const value = useMemo<NfcReaderContextValue>(
    () => ({ reader, kind, simulationAvailable, forceSimulated, setForceSimulated }),
    [reader, kind, simulationAvailable, forceSimulated, setForceSimulated],
  );

  return (
    <NfcReaderContext.Provider value={value}>
      {children}
      {simulationAvailable && <SimulatedNfcPicker reader={simulated} />}
    </NfcReaderContext.Provider>
  );
}

export function useNfcReader(): NfcReaderContextValue {
  const value = useContext(NfcReaderContext);
  if (!value) {
    throw new Error('useNfcReader debe usarse dentro de NfcReaderProvider.');
  }
  return value;
}
