import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

export interface Database {
  query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<Row>>;
  transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T>;
}

export class NeonDatabase implements Database {
  private readonly pool: Pool;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error('DATABASE_URL must be set to connect to Neon');
    }

    this.pool = new Pool({ connectionString });
  }

  query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<Row>> {
    return this.pool.query<Row>(text, [...values]);
  }

  async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async migrate(migrationsPath = resolve(process.cwd(), 'migrations')): Promise<void> {
    const migrationFiles = (await readdir(migrationsPath))
      .filter((file) => /^\d+_.+\.sql$/.test(file))
      .sort();

    for (const file of migrationFiles) {
      const migration = await readFile(resolve(migrationsPath, file), 'utf8');
      await this.pool.query(migration);
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
