#!/usr/bin/env node
// Proves backup-instance.sh and restore-instance.sh with synthetic data. Uses only its own
// disposable containers and a temporary folder; there is no way to name another target.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.length !== 2) throw new Error('No arguments accepted: this creates its own disposable instance');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const api = join(root, 'apps/api');
const argon2 = createRequire(join(api, 'package.json'))('argon2');
const work = mkdtempSync(join(tmpdir(), 'square-backup-'));
const containers = [];
let server;
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 << 20, ...options });
const script = (name, args, env = {}) => spawnSync('bash', [join(root, 'scripts', name), ...args], { cwd: work, encoding: 'utf8', timeout: 120_000, env: { ...process.env, ...env } });
const pass = (text) => console.log('PASS: ' + text);
const start = (image, args) => {
  const name = 'square-backup-' + randomUUID();
  run('docker', ['run', '--rm', '-d', '--name', name, ...args, image]);
  containers.push(name);
  return name;
};
const portOf = (name, port) => run('docker', ['port', name, port]).trim().match(/^127\.0\.0\.1:(\d+)$/)[1];
const freePort = () => new Promise((done) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

try {
  assert.ok(existsSync(join(api, 'dist/main.js')), 'Build the API first: pnpm --dir apps/api build');
  const pg = start('postgres:16-alpine', ['--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_USER=square_test', '-e', 'POSTGRES_PASSWORD=square_test', '-e', 'POSTGRES_DB=live', '-p', '127.0.0.1::5432']);
  const redis = start('redis:7-alpine', ['-p', '127.0.0.1::6379']);
  const sql = (statement, database = 'live') => run('docker', ['exec', '-i', pg, 'psql', '-X', '-U', 'square_test', '-d', database, '-v', 'ON_ERROR_STOP=1', '-At'], { input: statement }).trim();
  // The image restarts PostgreSQL once after its set-up; only TCP answers mean it is ready.
  for (let i = 0; spawnSync('docker', ['exec', pg, 'pg_isready', '-h', '127.0.0.1', '-U', 'square_test', '-d', 'live']).status !== 0; i++) {
    assert.ok(i < 60, 'Disposable PostgreSQL did not become ready');
    await new Promise((r) => setTimeout(r, 500));
  }
  const url = (database) => `postgresql://square_test:square_test@127.0.0.1:${portOf(pg, '5432/tcp')}/${database}?schema=public`;
  run(join(api, 'node_modules/.bin/prisma'), ['migrate', 'deploy', '--schema', join(api, 'prisma/schema.prisma')], { env: { ...process.env, DATABASE_URL: url('live') } });

  const password = 'synthetic-' + randomUUID();
  const hash = await argon2.hash(password);
  sql(`
    INSERT INTO "User" (id,email,name,"passwordHash","updatedAt") VALUES ('member','member@example.test','Synthetic member','${hash}',now());
    INSERT INTO "User" (id,name,"accountType","guardianId","updatedAt") VALUES ('child','Synthetic child','MANAGED_PROFILE','member',now());
    INSERT INTO "JournalEntry" (id,"userId",date,content,"updatedAt") VALUES ('entry','member','2026-01-05','{"thoughts":"before the loss"}',now());
    INSERT INTO "TaskAttempt" (id,"userId","taskId","taskVersion",response,correct,"idempotencyKey") VALUES
      ('a1','member','sample.save',1,'{"level":3}',true,'sample-save-1'),('a2','child','sample.save',1,'{"level":5}',true,'sample-save-2');
    CREATE SCHEMA instance_extension; CREATE TABLE instance_extension.state (id text PRIMARY KEY, data jsonb);
    INSERT INTO instance_extension.state VALUES ('x','{"kept":true}');
  `);
  const uploads = join(work, 'uploads');
  mkdirSync(join(uploads, 'avatars'), { recursive: true });
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  writeFileSync(join(uploads, 'avatars/member picture.png'), picture);

  const keygen = (name) => { run('age-keygen', ['-o', join(work, name)], { stdio: 'pipe' }); return readFileSync(join(work, name), 'utf8').match(/age1\w+/)[0]; };
  writeFileSync(join(work, 'recipients'), keygen('identity') + '\n');
  keygen('other-identity');
  const messages = join(work, 'messages');
  const hook = join(work, 'hook'); writeFileSync(hook, `#!/bin/sh\necho "$1" >> '${messages}'\n`); chmodSync(hook, 0o700);
  const backups = join(work, 'backups');
  const config = (changes = {}) => {
    const values = { BACKUP_DIR: backups, RECIPIENTS_FILE: join(work, 'recipients'), UPLOADS_DIR: uploads, DATABASE_NAME: 'live', DATABASE_USER: 'square_test', DATABASE_CONTAINER: pg, KEEP: 2, REVISION: 'test-revision', ON_FAILURE: hook, ...changes };
    const file = join(work, 'config-' + randomUUID());
    writeFileSync(file, Object.entries(values).map(([k, v]) => `${k}='${v}'`).join('\n') + '\n', { mode: 0o600 });
    return file;
  };
  const complete = () => (existsSync(backups) ? readdirSync(backups).filter((n) => !n.startsWith('.')).sort() : []);
  const said = () => (existsSync(messages) ? readFileSync(messages, 'utf8').trim().split('\n') : []);

  // Failures: reported, non-zero, nothing half-finished left.
  assert.equal(script('backup-instance.sh', [config(), '--check']).status, 1);
  assert.match(said().at(-1), /no complete backup in the last 26 hours/);
  for (const [changes, stage] of [[{ DATABASE_NAME: 'missing' }, 'database dump'], [{ UPLOADS_DIR: join(work, 'nowhere') }, 'configuration'], [{ RECIPIENTS_FILE: join(work, 'identity') }, 'configuration'], [{ AFTER_BACKUP: '/bin/false', BACKUP_DIR: join(work, 'copy-fails') }, 'copy to another place']]) {
    const before = said().length;
    const failed = script('backup-instance.sh', [config(changes)]);
    assert.notEqual(failed.status, 0);
    assert.equal(said().length, before + 1);
    assert.match(said().at(-1), new RegExp('failed during: ' + stage));
    assert.deepEqual(complete(), []);
    if (existsSync(backups)) assert.deepEqual(readdirSync(backups).filter((n) => n.startsWith('.partial')), []);
  }
  pass('a failed backup is reported and leaves nothing half-finished');

  const made = script('backup-instance.sh', [config({ AFTER_BACKUP: hook })]);
  assert.equal(made.status, 0, made.stderr);
  const backup = join(backups, complete()[0]);
  assert.equal(said().at(-1), backup, 'The copy hook receives the finished folder');
  assert.equal(script('backup-instance.sh', [config(), '--check']).status, 0);
  for (const file of readdirSync(backup)) {
    const bytes = readFileSync(join(backup, file));
    for (const secret of ['member@example.test', 'before the loss', hash, 'PGDMP']) assert.ok(!bytes.includes(secret), `${file} is not encrypted`);
  }
  pass('the backup is complete, encrypted and handed to the copy hook');

  // The loss: everything written after the backup is gone, the rest comes back.
  sql(`UPDATE "JournalEntry" SET content='{"thoughts":"after the backup"}'`);
  const restore = (database, folder, from = backup, identity = 'identity') => script('restore-instance.sh', [from, join(work, identity), join(work, folder)], { RESTORE_DATABASE_NAME: database, RESTORE_DATABASE_USER: 'square_test', RESTORE_DATABASE_CONTAINER: pg });
  const refused = (result, reason) => { assert.notEqual(result.status, 0); assert.match(result.stderr, reason); };
  refused(restore('live', 'restored'), /database is not empty/);
  sql('CREATE DATABASE recovered', 'postgres');
  refused(restore('recovered', 'uploads'), /uploads folder is not empty/);
  assert.notEqual(restore('recovered', 'restored', backup, 'other-identity').status, 0, 'A different key must not open the backup');
  const damaged = join(work, 'damaged');
  run('cp', ['-r', backup, damaged]);
  const cut = readFileSync(join(damaged, 'database.dump.age')).subarray(0, -100);
  writeFileSync(join(damaged, 'database.dump.age'), cut);
  refused(restore('recovered', 'restored', damaged), /damaged/);
  // Even with matching checksums a cut file does not decrypt.
  run('bash', ['-c', 'sha256sum INFO database.dump.age uploads.tar.gz.age > SHA256SUMS'], { cwd: damaged });
  assert.notEqual(restore('recovered', 'restored', damaged).status, 0);
  assert.equal(sql("SELECT count(*) FROM pg_tables WHERE schemaname='public'", 'recovered'), '0');
  assert.deepEqual(readdirSync(join(work, 'restored')), []);
  assert.equal(sql('SELECT content->>\'thoughts\' FROM "JournalEntry"'), 'after the backup');
  pass('a restore never overwrites data and refuses a wrong key or a damaged file');

  const began = Date.now();
  const restored = restore('recovered', 'restored');
  assert.equal(restored.status, 0, restored.stderr);
  const all = `SELECT jsonb_build_object('users',(SELECT jsonb_agg(to_jsonb(u) ORDER BY id) FROM "User" u),'attempts',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "TaskAttempt" t),'extension',(SELECT jsonb_agg(to_jsonb(e)) FROM instance_extension.state e),'migrations',(SELECT jsonb_agg(migration_name ORDER BY migration_name) FROM "_prisma_migrations"))`;
  assert.equal(sql(all, 'recovered'), sql(all));
  assert.deepEqual(readFileSync(join(work, 'restored/avatars/member picture.png')), picture);

  // The recovered instance starts and the member signs in with the old password.
  const port = await freePort();
  const running = join(work, 'instance'); mkdirSync(running);
  run('mv', [join(work, 'restored'), join(running, 'uploads')]);
  const secret = randomUUID() + randomUUID();
  server = spawn(process.execPath, [join(api, 'dist/main.js')], { cwd: running, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, NODE_ENV: 'production', CORS_ORIGINS: 'https://example.test', API_HOST: '127.0.0.1', API_PORT: String(port), DATABASE_URL: url('recovered'), REDIS_URL: `redis://127.0.0.1:${portOf(redis, '6379/tcp')}`, JWT_SECRET: secret, JWT_REFRESH_SECRET: 'refresh' + secret } });
  let errors = ''; server.stderr.on('data', (d) => { errors += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; !(await fetch(base + '/health').then((r) => r.ok, () => false)); i++) {
    assert.ok(i < 60 && server.exitCode === null, 'The recovered API did not start: ' + errors.slice(-500));
    await new Promise((r) => setTimeout(r, 500));
  }
  const login = (value) => fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'member@example.test', password: value }) });
  assert.equal((await login('wrong-' + password)).status, 401);
  const session = await login(password);
  assert.equal(session.status, 200);
  const headers = { authorization: 'Bearer ' + (await session.json()).accessToken };
  assert.equal((await (await fetch(base + '/api/p/journal/2026-01-05', { headers })).json()).content.thoughts, 'before the loss');
  const data = await (await fetch(base + '/api/gdpr/export', { headers })).json();
  assert.deepEqual([data.user.taskAttempts[0].response, data.profiles[0].taskAttempts[0].response], [{ level: 3 }, { level: 5 }]);
  assert.deepEqual(Buffer.from(await (await fetch(base + '/uploads/avatars/member%20picture.png')).arrayBuffer()), picture);
  pass(`the recovered instance starts, the member signs in and finds journal, saves and picture (${((Date.now() - began) / 1000).toFixed(0)} s)`);

  // Retention keeps the newest two and never touches anything else in the folder.
  for (const name of ['20200101T000000Z', '20200102T000000Z']) { mkdirSync(join(backups, name)); writeFileSync(join(backups, name, 'SHA256SUMS'), ''); }
  mkdirSync(join(backups, 'keep-me'));
  const newest = readdirSync(backups).filter((n) => /^2026|^202[7-9]/.test(n)).sort().at(-1);
  assert.equal(script('backup-instance.sh', [config()]).status, 0);
  const left = complete();
  assert.equal(left.length, 3);
  assert.ok(left.includes('keep-me') && left.includes(newest));
  for (const name of left) if (name !== 'keep-me') { const old = new Date(Date.now() - 27 * 3600_000); utimesSync(join(backups, name, 'SHA256SUMS'), old, old); }
  assert.equal(script('backup-instance.sh', [config(), '--check']).status, 1);
  pass('old backups are removed as configured and a missing daily backup is noticed');
} finally {
  server?.kill();
  if (containers.length) run('docker', ['rm', '-f', '-v', ...containers]);
  rmSync(work, { recursive: true, force: true });
}
