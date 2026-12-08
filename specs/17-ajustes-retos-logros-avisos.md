# Spec 17: Ajustes de Retos, Logros, XP y Avisos

**Tarea:** pendiente de asignar
**Owner:** @Samu
**Rama:** `Samu`
**Estado:** 📝 Aprobado
**Depende de:** Spec 04 (gamificación), Spec 09a (pasaporte), Spec 12 (logros de estand y de sala), Spec 13 (retos de los stands), Spec 13b (minijuegos) y Spec 14b (ranking de stands)
**Modifica:** Spec 13 (un reto por tipo, intentos por tipo) y Spec 04 / 09a / 10 (el sello ya no da XP)
**Fecha:** 2026-12-08
**Objetivo:** Que un estand pueda tener un quiz y un juego a la vez, que el quiz diga si aciertas o fallas, que no haya XP, que los logros bloqueados se vean bien y que sellos y logros se anuncien con un aviso flotante.

---

## 1. Descripción Funcional

### Quiz y juego en el mismo estand

Un estand tiene **cero o un reto de cada tipo**: como mucho un `CUESTIONARIO` (quiz) y como mucho un `MINIJUEGO` (juego) activos a la vez.

- El `STAFF` y el `ADMIN` organizador los añaden desde el formulario del estand en el mapa:
  - En «Nuevo estand», con los botones «Añadir quiz» y «Añadir juego». Los retos se guardan justo después de crear el estand.
  - En la ficha de un estand existente, hay una fila «Quiz» y otra «Juego». Cada una tiene «Añadir…», o «Editar» y «Quitar».
- El `EXHIBITOR` dueño ve las mismas dos filas en «Mi stand».
- El editor ya no deja cambiar el tipo: cada botón abre el editor de su tipo.

### Elegir quiz o juego al sellar

Al escanear un estand con reto y sin sello, el asistente elige qué jugar:

| Tipo | Intentos | Al agotarlos |
| --- | --- | --- |
| Quiz (`CUESTIONARIO`) | 1 | Sin sello |
| Juego (`MINIJUEGO`) | 3 | Sin sello |

- El primer intento fija el tipo. Después, el otro tipo queda bloqueado para esa persona en ese estand.
- La pantalla avisa antes de empezar: «Si eliges uno, no podrás jugar el otro».
- Si el estand solo tiene un tipo de reto, se ofrece solo ese.
- Si el tipo elegido se quita después y no le quedan intentos válidos, el estand se sella directamente. Es la misma regla de la Spec 13 para un reto borrado.
- Los intentos se siguen contando por persona y estand. El tipo de cada intento sale de su `reto_id`.

### Feedback del quiz

Tras responder cada pregunta, el quiz no avanza solo:

- Marca en verde la opción correcta y en rojo la elegida si es errónea.
- Muestra «¡Correcto!», «Incorrecto» o «Se acabó el tiempo», y lo anuncia al lector de pantalla.
- Muestra un botón «Siguiente», o «Ver resultado» en la última pregunta.
- La cuenta atrás se para mientras se revisa la respuesta.
- Al terminar, el resultado muestra siempre «Has acertado X de N», tanto si se supera como si no.

### Sin XP

- El sello, el reto y las valoraciones dejan de dar XP. No se escriben más filas en `xp_transactions`.
- El pasaporte, el escáner y la pantalla del reto dejan de mostrar XP.
- Se mantienen «Stands mejor valorados» (Spec 14b), el ranking del dashboard y la insignia «Crítico de stands».
- Las tablas `xp_transactions` (local y remota) se conservan sin uso. No se borran.

### Logros bloqueados visibles

- El pasaporte muestra los logros en una cuadrícula de insignias, justo debajo de la cabecera y el progreso.
- Las insignias conseguidas van en color. Las bloqueadas van en gris, con 🔒 y la pista («Sella su stand» o «Entra en la sala»).
- Si el evento no tiene logros, se muestra «Este evento aún no tiene logros».

### Aviso flotante al conseguir un sello o un logro

Al conseguir un sello, un logro o un nivel de la insignia «Crítico de stands», aparece una tarjeta flotante en la parte baja de la pantalla, al estilo de los logros de Steam:

- Muestra un icono, el título («Sello conseguido», «Logro desbloqueado» o «Insignia mejorada») y el nombre.
- Entra deslizándose y se cierra sola a los 4 s, o al tocarla.
- Si llegan varios avisos, se muestran de uno en uno, en orden.
- Es un `alert` accesible y no bloquea los toques del resto de la pantalla.
- La vibración no cambia.

Los logros de sala se guardan en el móvil del `STAFF` que registra la entrada (Spec 12). El asistente no recibe el aviso flotante al momento: los ve en su pasaporte al sincronizar.

### Logro «Invitado VIP»

Se retira de los datos demo el logro de sala «Invitado VIP» (`d8000000-0000-4000-8000-000000000002`). Las bases ya creadas lo reciben como borrado lógico. Los logros de sala siguen existiendo como función.

### Salas VIP sin logros

Las salas VIP (`required_role = 'VIP'`) no tienen logros ni pegatina NFC, y los estands situados dentro de ellas tampoco tienen logros. Los que ya existan no se muestran ni se consiguen, aunque se tuvieran.

### Pasaporte coherente con los sellos

- El pasaporte solo muestra logros vigentes: un logro borrado, retirado o VIP deja de verse aunque ya se tuviera. Cambia la regla de la Spec 12 («quitar un logro no retira los conseguidos»).
- La sincronización baja los sellos propios del servidor, para que «N de M stands» case con los logros de estand conseguidos en otro móvil.
- Hay una tarjeta de sello por estand del evento; las bloqueadas muestran el nombre del estand.

### Pegatinas NFC de sala

- El `STAFF` y el `ADMIN` organizador asignan, cambian o quitan la pegatina de una sala ya guardada desde su formulario del mapa, sin red, igual que la de un estand (Spec 16). Una pegatina activa por sala.
- El asistente la escanea con el escáner de sellos y consigue los logros de esa sala, sin sello. Si ya los tenía, o la sala no tiene logros, recibe un aviso informativo.
- Remoto: `0023_pegatinas_de_sala.sql` (índice `nfc_tags_punto_por_zona`, libera las pegatinas de salas VIP y `borrar_sala` libera la de la sala). Local: migración 31.

### Minijuegos en web

En web el minijuego se ejecuta en un iframe (`LienzoMinijuego.web.tsx`) en lugar de la WebView, sin cambiar el HTML generado.

## 2. Alcance

**Incluido:**

- Índice único `(stand_id, tipo)` en `stand_retos`, local y remoto (`0022_retos_por_tipo.sql`).
- Dominio de intentos por tipo (`MAX_INTENTOS_POR_TIPO`, `estadoRetosDelAsistente`).
- Elección de quiz o juego en `ScannerScreen` y ruta `reto/[standId]?tipo=…`.
- Botones «Añadir quiz» y «Añadir juego» en el formulario del estand y en «Mi stand».
- Revisión por pregunta en el quiz.
- Retirada del XP del dominio y de la UI.
- Cuadrícula de logros en el pasaporte.
- Evento `RecompensaConseguida` y aviso flotante.
- Borrado lógico del logro «Invitado VIP» en local, remoto y seed.

**Fuera de alcance:**

- Estética retro pixel art con neón (fase siguiente).
- Borrar las tablas o la columna de XP.
- Avisar al asistente al momento de un logro de sala conseguido en el móvil del `STAFF`.
- Intentos configurables por estand.

## 3. Modelo de Datos

### Supabase (`supabase/migrations/0022_retos_por_tipo.sql`, reflejada en `schema.sql`)

```sql
DROP INDEX IF EXISTS stand_retos_stand_key;
CREATE UNIQUE INDEX stand_retos_stand_tipo_key
  ON stand_retos (stand_id, tipo) WHERE deleted_at IS NULL;

UPDATE event_achievements SET deleted_at = now()
WHERE id = 'd8000000-0000-4000-8000-000000000002' AND deleted_at IS NULL;
```

Verificación: `supabase/verificacion/17_retos_por_tipo.sql`.

### SQLite (migración al final de `MIGRATIONS`)

- `DROP INDEX idx_stand_retos_stand_activo` y `CREATE UNIQUE INDEX idx_stand_retos_stand_tipo ON stand_retos(stand_id, tipo) WHERE deleted_at IS NULL`.
- Borrado lógico del logro `d8000000-0000-4000-8000-000000000002`.

### Dominio

```ts
export const MAX_INTENTOS_POR_TIPO: Readonly<Record<TipoReto, number>> = { CUESTIONARIO: 1, MINIJUEGO: 3 };

export interface IntentoDelAsistente { tipo: TipoReto; resultado: ResultadoIntento }
export interface OpcionReto { reto: RetoStand; intentosRestantes: number }

export function estadoRetosDelAsistente(
  retos: readonly RetoStand[],
  intentos: readonly IntentoDelAsistente[],
): { superado: boolean; tipoBloqueado: TipoReto | null; opciones: OpcionReto[] };
```

- `CHALLENGE_REQUIRED` pasa a `{ stand, opciones: OpcionReto[] }`.
- Nuevo evento `RecompensaConseguida { v: 1, tipo: 'SELLO' | 'LOGRO' | 'INSIGNIA', titulo, detalle, at }`.

## 4. Historias de Usuario

### [US-17.1] Quiz y juego en el mismo estand
**Criterios de Aceptación (Definition of Done):**
- [ ] Un estand admite un quiz y un juego activos a la vez, pero no dos del mismo tipo.
- [ ] «Nuevo estand» tiene «Añadir quiz» y «Añadir juego», y los retos se guardan al crear el estand.
- [ ] La ficha del estand y «Mi stand» muestran una fila por tipo, con «Añadir», «Editar» y «Quitar».
- [ ] La subida y la bajada de `stand_retos` aceptan un reto de cada tipo por estand.

### [US-17.2] Elegir quiz o juego
**Criterios de Aceptación (Definition of Done):**
- [ ] Con los dos tipos, el escáner ofrece «Hacer quiz (1 intento)» y «Jugar (N intentos)», y avisa de que elegir uno bloquea el otro.
- [ ] El quiz tiene 1 intento; el juego, 3.
- [ ] Tras el primer intento solo se ofrece ese tipo; entrar por la ruta con el otro tipo no permite jugarlo.
- [ ] Agotados los intentos del tipo elegido, no hay sello.

### [US-17.3] Feedback del quiz
**Criterios de Aceptación (Definition of Done):**
- [ ] Tras cada respuesta se marca la correcta y, si falla, la elegida; se muestra y se anuncia «¡Correcto!», «Incorrecto» o «Se acabó el tiempo».
- [ ] El quiz avanza con «Siguiente» o «Ver resultado», y la cuenta atrás se para durante la revisión.
- [ ] El resultado muestra «Has acertado X de N», se supere o no.

### [US-17.4] Sin XP
**Criterios de Aceptación (Definition of Done):**
- [ ] Sellar, superar un reto o valorar no crea filas en `xp_transactions`.
- [ ] No aparece XP en el pasaporte, el escáner, el reto ni sus etiquetas accesibles.
- [ ] «Stands mejor valorados» y el ranking del dashboard siguen funcionando.

### [US-17.5] Aviso flotante de sello y logro
**Criterios de Aceptación (Definition of Done):**
- [ ] Un sello nuevo, cada logro nuevo y cada nivel nuevo de la insignia publican `RecompensaConseguida`.
- [ ] El aviso aparece abajo, se cierra a los 4 s o al tocarlo, y los avisos se encadenan en orden.
- [ ] El aviso es accesible (`accessibilityRole="alert"`) y no bloquea el resto de la pantalla.

### [US-17.6] Logros bloqueados visibles y sin «Invitado VIP»
**Criterios de Aceptación (Definition of Done):**
- [ ] El pasaporte muestra arriba una cuadrícula con todos los logros del evento, con los bloqueados en gris y con 🔒.
- [ ] Sin logros, se muestra «Este evento aún no tiene logros».
- [ ] El logro «Invitado VIP» no está en `seed.sql` ni en `demoSeedData.ts`, y las bases existentes lo tienen borrado.
- [ ] `npm run test:domain`, `npx tsc --noEmit`, `npx expo lint` y `npm test` pasan.

### [US-17.7] Logros de sala con pegatina NFC y sin logros VIP
**Criterios de Aceptación (Definition of Done):**
- [x] El `STAFF` y el `ADMIN` organizador asignan la pegatina de una sala no VIP desde su ficha del mapa.
- [x] Escanear la pegatina de una sala da sus logros una sola vez, sin sello, con aviso flotante.
- [x] Una sala VIP, o una sala sin logros, da un aviso informativo y no guarda nada.
- [x] Los logros de una sala VIP o de un estand dentro de ella no se muestran ni se consiguen.
- [x] La sincronización baja los sellos propios y el pasaporte solo cuenta logros vigentes.
- [ ] Validado en dispositivo con NFC real y con la `0023` aplicada en remoto.

## 5. Decisiones Tomadas y Descartadas

- **Sí:** pegatina NFC por sala en lugar de dar los logros de sala solo en Puertas. Los asistentes no podían conseguirlos.
- **Sí:** ocultar los logros ya conseguidos que dejan de ser vigentes. Así el pasaporte casa con los sellos.

- **Sí:** un reto por tipo y estand. Es lo mínimo para elegir entre quiz y juego.
- **No:** varios quizzes o varios juegos por estand.
- **Sí:** el quiz tiene 1 intento y el juego 3. Lo decidió el usuario: el quiz se puede memorizar; el juego depende de la habilidad.
- **Sí:** el primer intento bloquea el otro tipo. Evita probar los dos para conseguir el sello.
- **Sí:** quitar el XP sin borrar tablas. Las migraciones remotas ya están aplicadas y borrar no aporta nada.
- **Sí:** mantener el ranking de stands. Se basa en valoraciones, no en XP.
- **Sí:** un evento de dominio propio para el aviso (`RecompensaConseguida`). `HapticFeedbackRequested` no lleva nombre.
- **No:** reutilizar el banner de `NotificationProvider`. Está ligado a los avisos del evento.

## 6. Riesgos Identificados

| Riesgo | Mitigación |
| --- | --- |
| Un móvil sin actualizar baja dos retos de un estand y solo admite uno. | `aplicarRetosRemotos` de la versión antigua descarta el segundo; no rompe la sincronización. |
| La `0022` no está aplicada en remoto y se sube un segundo reto. | El servidor rechaza el upsert por el índice antiguo; el reto queda `PENDING` hasta aplicarla. La aplican los organizadores. |
| Intentos hechos antes de esta spec con el límite de 3 en un quiz. | Se cuentan con el límite nuevo: si ya hubo uno, el quiz queda agotado. Se acepta. |
