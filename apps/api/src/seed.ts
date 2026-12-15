import bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { databaseUrl } from './db/db.module';
import * as schema from './db/schema';

export const DEFAULT_WORK_TYPES = [
  { code: 'backend', name: 'Бэкенд', sortOrder: 10 },
  { code: 'frontend', name: 'Фронтенд', sortOrder: 20 },
  { code: 'devops', name: 'DevOps', sortOrder: 30 },
  { code: 'tech_writer', name: 'Технический писатель', sortOrder: 40 },
  { code: 'analyst', name: 'Аналитик', sortOrder: 50 },
  { code: 'pm', name: 'Руководитель проекта', sortOrder: 60 },
];

/**
 * Начальные данные. Идемпотентно: существующие записи не трогает,
 * поэтому правки справочника через админку не затираются при перезапуске.
 */
export async function runSeed(url = databaseUrl()) {
  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema });
  try {
    await db.insert(schema.workTypes).values(DEFAULT_WORK_TYPES).onConflictDoNothing();

    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    if (email && password) {
      const inserted = await db
        .insert(schema.users)
        .values({
          email,
          fullName: process.env.ADMIN_NAME || 'Администратор',
          role: 'ADMIN',
          passwordHash: await bcrypt.hash(password, 10),
        })
        .onConflictDoNothing()
        .returning({ id: schema.users.id });
      if (inserted.length) console.log(`Admin user created: ${email}`);
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  runSeed()
    .then(() => console.log('Seed done'))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
