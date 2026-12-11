import { router } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { DoorResultTone } from '../domain/b2b/doorAccess';
import type { UserRole } from '../domain/map/mapTypes';
import { useDoorAccess } from '../hooks/useDoorAccess';

import { colores, fuentes } from '../theme';
const ROLE_LABELS: Record<UserRole, string> = {
    ATTENDEE: 'Asistente',
    EXHIBITOR: 'Expositor',
    VIP: 'VIP',
    STAFF: 'Staff',
};

/** Fondos de la pantalla de resultado con texto blanco (contraste WCAG AA ≥ 6:1). */
const RESULT_BACKGROUND: Record<DoorResultTone, string> = {
    granted: colores.exito,
    denied: colores.peligro,
    warning: colores.aviso,
};

/**
 * Control de accesos en puerta (Spec 05, US-5.2; TASK-25). El staff elige la zona, lee la
 * pulsera (real o simulada) y ve a pantalla completa si la persona puede entrar.
 */
export default function DoorAccessScreen() {
    const {
        canUse,
        zones,
        zonesLoaded,
        selectedZone,
        selectZone,
        scanning,
        result,
        error,
        scan,
        cancel,
        clearResult,
    } = useDoorAccess();

    if (!canUse) {
        return (
            <View style={styles.centered}>
                <Text style={styles.heading} accessibilityRole="header">
                    Control de accesos
                </Text>
                <Text style={styles.text}>Solo el staff del evento puede usar el control de puertas.</Text>
            </View>
        );
    }

    if (result) {
        return (
            <View
                style={[styles.result, { backgroundColor: RESULT_BACKGROUND[result.tone] }]}
                testID={`door-result-${result.tone}`}
            >
                <View accessible accessibilityRole="alert" accessibilityLabel={result.announcement} style={styles.resultCopy}>
                    <Text style={styles.resultIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                        {result.icon}
                    </Text>
                    <Text style={styles.resultTitle}>{result.title}</Text>
                    <Text style={styles.resultMessage}>{result.message}</Text>
                </View>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Siguiente lectura"
                    onPress={clearResult}
                    style={styles.resultButton}
                >
                    <Text style={[styles.resultButtonText, { color: RESULT_BACKGROUND[result.tone] }]}>Siguiente lectura</Text>
                </Pressable>
            </View>
        );
    }

    return (
        <ScrollView contentContainerStyle={styles.container}>
            <Text style={styles.heading} accessibilityRole="header">
                Control de accesos
            </Text>

            <Text style={styles.label}>Zona en la que haces el control</Text>
            {!zonesLoaded ? (
                <ActivityIndicator accessibilityLabel="Cargando zonas" color={colores.texto} />
            ) : zones.length === 0 ? (
                <Text style={styles.text}>Este evento todavía no tiene zonas.</Text>
            ) : (
                <View style={styles.zones} accessibilityRole="radiogroup">
                    {zones.map((zone) => {
                        const selected = zone.id === selectedZone?.id;
                        const requirement = zone.required_role ? `requiere ${ROLE_LABELS[zone.required_role]}` : 'zona pública';
                        return (
                            <Pressable
                                key={zone.id}
                                accessibilityRole="radio"
                                accessibilityState={{ checked: selected, disabled: scanning }}
                                accessibilityLabel={`${zone.name}, ${requirement}`}
                                disabled={scanning}
                                onPress={() => selectZone(zone.id)}
                                style={[styles.zone, selected && styles.zoneSelected]}
                            >
                                <Text style={[styles.zoneName, selected && styles.zoneTextSelected]}>{zone.name}</Text>
                                <Text style={[styles.zoneRequirement, selected && styles.zoneTextSelected]}>{requirement}</Text>
                            </Pressable>
                        );
                    })}
                </View>
            )}

            {scanning ? (
                <View style={styles.scanning}>
                    <ActivityIndicator color={colores.texto} />
                    <Text style={styles.text} accessibilityLiveRegion="polite">
                        Acerca la pulsera al móvil…
                    </Text>
                    <Pressable accessibilityRole="button" accessibilityLabel="Cancelar lectura" onPress={cancel} style={styles.secondaryButton}>
                        <Text style={styles.secondaryButtonText}>Cancelar</Text>
                    </Pressable>
                </View>
            ) : (
                <View style={styles.actions}>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Registrar entrada"
                        accessibilityState={{ disabled: !selectedZone }}
                        disabled={!selectedZone}
                        onPress={() => void scan('ENTRY')}
                        style={[styles.primaryButton, !selectedZone && styles.buttonDisabled]}
                    >
                        <Text style={styles.primaryButtonText}>Registrar entrada</Text>
                    </Pressable>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Registrar salida"
                        accessibilityState={{ disabled: !selectedZone }}
                        disabled={!selectedZone}
                        onPress={() => void scan('EXIT')}
                        style={[styles.secondaryButton, !selectedZone && styles.buttonDisabled]}
                    >
                        <Text style={styles.secondaryButtonText}>Registrar salida</Text>
                    </Pressable>
                </View>
            )}

            {error ? (
                <Text style={styles.error} accessibilityRole="alert">
                    {error}
                </Text>
            ) : null}

            {/* Spec 12 (US-12.7): a la salida del recinto se entrega el premio del pasaporte. */}
            <Pressable
                accessibilityRole="button"
                accessibilityLabel="Salida y premios"
                accessibilityHint="Escanea la pulsera para entregar el premio del pasaporte"
                disabled={scanning}
                onPress={() => router.push('/salida')}
                style={[styles.secondaryButton, scanning && styles.buttonDisabled]}
            >
                <Text style={styles.secondaryButtonText}>Salida y premios</Text>
            </Pressable>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    container: { padding: 20, gap: 16, backgroundColor: colores.superficie, flexGrow: 1 },
    centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colores.superficie },
    heading: { fontSize: 22, fontFamily: fuentes.pixel, color: colores.texto },
    label: { fontSize: 15, fontWeight: '600', color: colores.texto },
    text: { fontSize: 15, color: colores.textoSuave, textAlign: 'center' },
    zones: { gap: 8 },
    zone: { borderWidth: 2, borderColor: colores.bordeControl, borderRadius: 2, padding: 12, backgroundColor: colores.superficie },
    zoneSelected: { backgroundColor: colores.primario },
    zoneName: { fontSize: 16, fontWeight: '700', color: colores.texto },
    zoneRequirement: { fontSize: 14, color: colores.textoSuave, marginTop: 2 },
    zoneTextSelected: { color: colores.sobreNeon },
    actions: { gap: 12 },
    scanning: { alignItems: 'center', gap: 12 },
    primaryButton: { backgroundColor: colores.primario, borderRadius: 2, paddingVertical: 16, alignItems: 'center' },
    primaryButtonText: { color: colores.sobreNeon, fontSize: 15, fontFamily: fuentes.pixel },
    secondaryButton: {
        borderWidth: 2,
        borderColor: colores.bordeControl,
        borderRadius: 2,
        paddingVertical: 14,
        paddingHorizontal: 20,
        alignItems: 'center',
        backgroundColor: colores.superficie,
    },
    secondaryButtonText: { color: colores.texto, fontSize: 15, fontFamily: fuentes.pixel },
    buttonDisabled: { opacity: 0.5 },
    error: { fontSize: 15, color: colores.peligro, textAlign: 'center' },
    result: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 32 },
    resultCopy: { alignItems: 'center', gap: 12 },
    resultIcon: { fontSize: 96, fontWeight: '800', color: colores.sobreNeon },
    resultTitle: { fontSize: 22, fontFamily: fuentes.pixel, color: colores.sobreNeon, textAlign: 'center' },
    resultMessage: { fontSize: 20, color: colores.sobreNeon, textAlign: 'center' },
    resultButton: { backgroundColor: colores.superficie, borderRadius: 2, paddingVertical: 16, paddingHorizontal: 28 },
    resultButtonText: { fontSize: 15, fontFamily: fuentes.pixel },
});