import { CopyObjectCommand, DeleteObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { PrismaClient } from '@prisma/client';

/**
 * Moves lesson files that were stored in a public S3 bucket before `private/`
 * existed. Run once per instance (docs/SECURITY.md); without --apply it only
 * says what it would do. It can be repeated: a run that was cut off continues.
 */
const OLD_PREFIX = 'uploads/';
const NEW_PREFIX = 'private/';
// Pictures stay public, everything else a member can upload is for members only.
const PICTURE = /\.(jpe?g|png|gif|webp)$/i;
/** Columns this tool rewrites itself. */
const REWRITTEN = new Set(['Upload.key', 'Upload.url', 'LessonAttachment.url', 'RecordingAttachment.url', 'PostAttachment.url']);

export interface ProtectResult {
  moved: string[];
  /** Also mentioned in other texts, which would lose their link: left alone. */
  elsewhere: { key: string; columns: string[] }[];
  failed: { key: string; reason: string }[];
}

const missing = (err: unknown) => ['NotFound', 'NoSuchKey'].includes((err as { name?: string }).name ?? '');

export async function protectStoredFiles(prisma: PrismaClient, s3: S3Client, bucket: string, apply: boolean): Promise<ProtectResult> {
  const result: ProtectResult = { moved: [], elsewhere: [], failed: [] };
  const uploads = (await prisma.upload.findMany({
    where: { OR: [{ key: { startsWith: OLD_PREFIX } }, { key: { startsWith: NEW_PREFIX } }] },
    select: { id: true, key: true, url: true },
    orderBy: { createdAt: 'asc' },
  })).filter(({ key }) => !PICTURE.test(key));
  const mentions = await otherMentions(prisma, uploads.filter(({ key }) => key.startsWith(OLD_PREFIX)).map(({ key }) => key));

  for (const { id, key, url } of uploads) {
    try {
      if (key.startsWith(NEW_PREFIX)) {
        // An earlier run may have stopped before it removed the public copy.
        const old = OLD_PREFIX + key.slice(NEW_PREFIX.length);
        if (!(await exists(s3, bucket, old))) continue;
        if (apply) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: old }));
        result.moved.push(old);
        continue;
      }
      const columns = mentions.get(key);
      if (columns) {
        result.elsewhere.push({ key, columns });
        continue;
      }
      if (!(await exists(s3, bucket, key))) {
        result.failed.push({ key, reason: 'not in the bucket' });
        continue;
      }
      if (apply) {
        const target = NEW_PREFIX + key.slice(OLD_PREFIX.length);
        const CopySource = [bucket, ...key.split('/')].map(encodeURIComponent).join('/');
        await s3.send(new CopyObjectCommand({ Bucket: bucket, CopySource, Key: target }));
        const data = { url: `/uploads/${target}` };
        await prisma.$transaction([
          prisma.upload.update({ where: { id }, data: { key: target, ...data } }),
          prisma.lessonAttachment.updateMany({ where: { url }, data }),
          prisma.recordingAttachment.updateMany({ where: { url }, data }),
          prisma.postAttachment.updateMany({ where: { url }, data }),
        ]);
        // Last, so that the file is never missing.
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      }
      result.moved.push(key);
    } catch (err) {
      result.failed.push({ key, reason: (err as Error).name });
    }
  }
  return result;
}

async function exists(s3: S3Client, bucket: string, key: string): Promise<boolean> {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (err) {
    if (missing(err)) return false;
    throw err;
  }
}

/** Every other text in the database that names one of the files, plugin tables included. */
async function otherMentions(prisma: PrismaClient, keys: string[]): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  if (!keys.length) return found;
  const wanted = new Set(keys);
  const columns = await prisma.$queryRaw<{ table: string; column: string }[]>`
    SELECT c.table_name::text AS "table", c.column_name::text AS "column"
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = current_schema() AND t.table_type = 'BASE TABLE'
      AND c.udt_name IN ('text', 'varchar', 'json', 'jsonb', '_text')`;
  const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
  for (const { table, column } of columns) {
    if (REWRITTEN.has(`${table}.${column}`)) continue;
    // Stored keys hold a member id, a UUID and a cleaned name (uploads.service.ts).
    const rows = await prisma.$queryRawUnsafe<{ key: string }[]>(
      `SELECT DISTINCT (regexp_matches(${quote(column)}::text, 'uploads/[A-Za-z0-9-]+/[A-Za-z0-9._-]+', 'g'))[1] AS key
       FROM ${quote(table)} WHERE ${quote(column)}::text LIKE '%uploads/%'`,
    );
    for (const { key } of rows) {
      if (wanted.has(key)) found.set(key, [...(found.get(key) ?? []), `${table}.${column}`]);
    }
  }
  return found;
}

async function main() {
  const { S3_ENDPOINT: endpoint, S3_ACCESS_KEY: accessKeyId, S3_SECRET_KEY: secretAccessKey } = process.env;
  if (!endpoint || !accessKeyId || !secretAccessKey) {
    console.log('S3 is not configured. Files on disk are already protected; nothing to do.');
    return;
  }
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaClient();
  const s3 = new S3Client({ endpoint, region: process.env.S3_REGION || 'us-east-1', credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true });
  try {
    const { moved, elsewhere, failed } = await protectStoredFiles(prisma, s3, process.env.S3_BUCKET || 'uploads', apply);
    for (const key of moved) console.log(`${apply ? 'moved' : 'would move'}: ${key}`);
    for (const { key, columns } of elsewhere) console.log(`left public, also linked in ${columns.join(', ')}: ${key}`);
    for (const { key, reason } of failed) console.log(`failed (${reason}): ${key}`);
    console.log(`${moved.length} ${apply ? 'moved' : 'to move'}, ${elsewhere.length} left public, ${failed.length} failed.`);
    if (!apply && moved.length) console.log('Nothing was changed. Run again with --apply.');
    if (failed.length) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: Error) => {
    console.error(`Stopped: ${err.message}`);
    process.exitCode = 1;
  });
}
