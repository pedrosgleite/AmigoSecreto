import { config } from 'dotenv';
import { resolve } from 'node:path';
import { NeonDatabase } from './database.js';

config({ path: [resolve(process.cwd(), '.env.local'), resolve(process.cwd(), '.env')] });

const database = new NeonDatabase();
try {
  await database.migrate();
  console.info('Neon database migration completed.');
} finally {
  await database.close();
}
