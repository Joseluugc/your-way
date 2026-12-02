// app-eventos/src/database/DoorUserRepository.ts
import type { SQLiteDatabase } from 'expo-sqlite';
import type { DoorUser, DoorUserLookupPort } from '../domain/b2b/doorAccess.ts';
import type { UUID } from '../domain/map/mapTypes';

/**
 * Consulta en SQLite a la persona de una pulsera para el control de puertas (TASK-25).
 * `users.role` guarda en local el rol de la persona en el evento (Spec 09b).
 */
export class DoorUserRepository implements DoorUserLookupPort {
    private readonly database: SQLiteDatabase;

    constructor(database: SQLiteDatabase) {
        this.database = database;
    }

    findUserById(userId: UUID): Promise<DoorUser | null> {
        return this.database.getFirstAsync<DoorUser>(
            'SELECT id, name, role FROM users WHERE id = ?',
            userId,
        );
    }
}