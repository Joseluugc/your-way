// app-eventos/src/database/DoorUserRepository.ts
import type { SQLiteDatabase } from 'expo-sqlite';
import type { DoorUserLookupPort, DoorUserRecord } from '../domain/b2b/doorAccess.ts';
import type { UUID } from '../domain/map/mapTypes';

/**
 * Consulta en SQLite a la persona de una pulsera para el control de puertas (TASK-25).
 * `users.role` guarda en local el rol de la persona en el evento (Spec 09b) y `users.evento_id`
 * su evento: la sincronización lo deja a `NULL` cuando ya no es miembro activo (Spec 15, US-15.6).
 */
export class DoorUserRepository implements DoorUserLookupPort {
    private readonly database: SQLiteDatabase;

    constructor(database: SQLiteDatabase) {
        this.database = database;
    }

    findUserById(userId: UUID): Promise<DoorUserRecord | null> {
        return this.database.getFirstAsync<DoorUserRecord>(
            'SELECT id, name, role, evento_id AS eventoId FROM users WHERE id = ?',
            userId,
        );
    }
}