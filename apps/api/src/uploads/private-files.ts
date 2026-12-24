import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { extname } from 'path';
import type { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import type { S3Service } from './s3.service';
import { setUploadHeaders } from './sandboxed-files';

const logger = new Logger('PrivateFiles');

/**
 * Serves lesson files and the like from S3 under /uploads, after
 * protectLessonAttachments has checked the signed link. With disk storage the
 * static route has already answered.
 */
export function servePrivateFiles(s3: S3Service) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    // Malformed escapes were refused before.
    const key = decodeURIComponent(req.path).slice(1);
    // One plain range, as players send it. Anything else gets the whole file.
    const range = /^bytes=(\d+-\d*|-\d+)$/.test(req.headers.range ?? '') ? req.headers.range : undefined;
    try {
      const object = await s3.readPrivate(key, range);
      if (!object) return next();
      setUploadHeaders(res, key);
      res.status(object.ContentRange ? 206 : 200);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=0');
      // By extension, as on disk: the type sent with the upload could turn a
      // document's name into a page without the isolation above.
      res.type(extname(key) || 'application/octet-stream');
      if (object.ContentLength !== undefined) res.setHeader('Content-Length', object.ContentLength);
      if (object.ContentRange) res.setHeader('Content-Range', object.ContentRange);
      const body = object.Body as Readable;
      if (req.method === 'HEAD') {
        body.destroy();
        return res.end();
      }
      await pipeline(body, res);
    } catch (err) {
      if ((err as { name?: string }).name === 'InvalidRange') return res.status(416).end();
      // The reader closed the page or skipped ahead.
      if ((err as { code?: string }).code === 'ERR_STREAM_PREMATURE_CLOSE') return;
      logger.warn(`Could not read a stored file: ${(err as Error).name}`);
      if (res.headersSent) res.destroy();
      else res.status(502).end();
    }
  };
}
