import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { logError, logInfo } from '../lib/logger.js';
import * as schema from './schema.js';
import { pool } from './index.js';

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));
const tables = Object.values(schema).map(getTableConfig);
const migrationLock = [731245, 1];

function quoteIdentifier(identifier) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function matchesColumnType(expectedType, column) {
  const varchar = /^varchar\((\d+)\)$/.exec(expectedType);
  if (varchar) {
    return (
      column.data_type === 'character varying' &&
      column.character_maximum_length === Number(varchar[1])
    );
  }

  const numeric = /^numeric\((\d+),\s*(\d+)\)$/.exec(expectedType);
  if (numeric) {
    return (
      column.data_type === 'numeric' &&
      column.numeric_precision === Number(numeric[1]) &&
      column.numeric_scale === Number(numeric[2])
    );
  }

  const types = {
    boolean: 'boolean',
    integer: 'integer',
    jsonb: 'jsonb',
    text: 'text',
    timestamp: 'timestamp without time zone',
    uuid: 'uuid',
  };
  return column.data_type === types[expectedType];
}

function getExpectedConstraints(table) {
  const constraints = [];
  const primaryColumns = table.columns.filter((column) => column.primary);
  if (primaryColumns.length) {
    constraints.push({
      name: `${table.name}_pkey`,
      table: table.name,
      type: 'primary',
      columns: primaryColumns.map((column) => column.name),
    });
  }

  for (const column of table.columns.filter((item) => item.isUnique)) {
    constraints.push({
      name: column.uniqueName || `${table.name}_${column.name}_unique`,
      table: table.name,
      type: 'unique',
      columns: [column.name],
    });
  }

  for (const constraint of table.uniqueConstraints) {
    constraints.push({
      name: constraint.getName(),
      table: table.name,
      type: 'unique',
      columns: constraint.columns.map((column) => column.name),
    });
  }

  for (const foreignKey of table.foreignKeys) {
    constraints.push({
      name: foreignKey.getName(),
      table: table.name,
      type: 'foreign',
    });
  }

  return constraints;
}

async function baselineExistingDatabase(client, migrations) {
  const journal = await client.query(
    `select count(*)::int as count
     from information_schema.tables
     where table_schema = 'drizzle' and table_name = '__drizzle_migrations'`
  );
  let existingRecords = [];
  let staleInitialRecord;
  if (journal.rows[0].count) {
    const records = await client.query(
      'select id, hash, created_at from drizzle.__drizzle_migrations order by created_at desc'
    );
    existingRecords = records.rows;
    if (existingRecords.some((record) =>
      migrations.some((migration) =>
        migration.hash === record.hash && Number(record.created_at) === migration.folderMillis
      )
    )) {
      return;
    }
    staleInitialRecord = existingRecords.find((record) =>
      record.hash === migrations[0].hash &&
      Number(record.created_at) < migrations[0].folderMillis
    );
    if (
      !staleInitialRecord &&
      existingRecords.some((record) => Number(record.created_at) >= migrations[0].folderMillis)
    ) {
      throw new Error('Database migration history does not match the available migrations');
    }
  }

  if (migrations.length > 2) {
    throw new Error('Database has no migration baseline and requires manual reconciliation');
  }

  const tableNames = tables.map((table) => table.name);
  const result = await client.query(
    `select table_name, column_name, data_type, character_maximum_length,
            numeric_precision, numeric_scale, is_nullable, column_default
     from information_schema.columns
     where table_schema = 'public' and table_name = any($1::text[])`,
    [tableNames]
  );
  const existingTables = new Set(result.rows.map((row) => row.table_name));
  if (!existingTables.size) return;
  if (tableNames.some((name) => !existingTables.has(name))) {
    throw new Error('Existing database does not match the initial migration');
  }

  const actualColumns = new Map(result.rows.map((row) => [`${row.table_name}.${row.column_name}`, row]));
  for (const table of tables) {
    const expectedColumns = new Set(table.columns.map((column) => column.name));
    const tableColumns = result.rows.filter((row) => row.table_name === table.name);
    if (
      tableColumns.length !== expectedColumns.size ||
      table.columns.some((column) => {
        const actual = actualColumns.get(`${table.name}.${column.name}`);
        return (
          !actual ||
          !matchesColumnType(column.getSQLType(), actual) ||
          column.notNull !== (actual.is_nullable === 'NO') ||
          column.hasDefault !== (actual.column_default !== null)
        );
      })
    ) {
      throw new Error('Existing database does not match the initial migration');
    }
  }

  const expectedConstraints = tables.flatMap(getExpectedConstraints);
  const actualConstraints = await client.query(
    `select constraints.conname, tables.relname as table_name
     from pg_constraint as constraints
     join pg_class as tables on tables.oid = constraints.conrelid
     join pg_namespace as namespaces on namespaces.oid = tables.relnamespace
     where namespaces.nspname = 'public' and constraints.contype in ('p', 'f', 'u')`
  );
  const existingConstraints = new Set(
    actualConstraints.rows.map((row) => `${row.table_name}.${row.conname}`)
  );
  const missingConstraints = expectedConstraints.filter(
    (constraint) => !existingConstraints.has(`${constraint.table}.${constraint.name}`)
  );

  await client.query('begin');
  try {
    await client.query('create schema if not exists drizzle');
    await client.query(
      `create table if not exists drizzle.__drizzle_migrations (
         id serial primary key,
         hash text not null,
         created_at bigint
       )`
    );

    for (const constraint of missingConstraints) {
      let statement;
      if (constraint.type === 'foreign') {
        statement = migrations[0].sql.find((query) =>
          query.includes(`ADD CONSTRAINT "${constraint.name}"`)
        );
      } else {
        const columns = constraint.columns.map(quoteIdentifier).join(', ');
        const kind = constraint.type === 'primary' ? 'PRIMARY KEY' : 'UNIQUE';
        statement = `ALTER TABLE ${quoteIdentifier(constraint.table)} ADD CONSTRAINT ${quoteIdentifier(constraint.name)} ${kind} (${columns})`;
      }

      if (!statement) throw new Error('Initial migration is missing a required constraint');
      await client.query(statement);
    }

    if (staleInitialRecord) {
      await client.query(
        'update drizzle.__drizzle_migrations set created_at = $1 where id = $2',
        [migrations[0].folderMillis, staleInitialRecord.id]
      );
    } else {
      await client.query(
        'insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)',
        [migrations[0].hash, migrations[0].folderMillis]
      );
    }
    await client.query('commit');
    logInfo('database_baseline_completed');
  } catch (error) {
    await client.query('rollback');
    throw error;
  }
}

export async function initializeDatabase() {
  let client;
  let lockAcquired = false;
  let failure;
  let stage = 'connection';

  try {
    client = await pool.connect();
    await client.query('select pg_advisory_lock($1, $2)', migrationLock);
    lockAcquired = true;
    await client.query('select 1');

    const migrations = readMigrationFiles({ migrationsFolder });
    if (!migrations.length) throw new Error('No database migrations found');

    stage = 'baseline';
    await baselineExistingDatabase(client, migrations);
    stage = 'migration';
    await migrate(drizzle(client, { schema }), { migrationsFolder });
    logInfo('database_ready');
  } catch (error) {
    failure = error;
    logError(`database_${stage}_failed`, error);
    throw new Error(`Database ${stage} check failed`, { cause: error });
  } finally {
    if (client) {
      if (lockAcquired && !failure) {
        try {
          await client.query('select pg_advisory_unlock($1, $2)', migrationLock);
        } catch (error) {
          logError('database_migration_lock_release_failed', error);
          client.release(error);
          throw new Error('Database migration lock release failed');
        }
      }
      client.release(failure);
    }
  }
}
