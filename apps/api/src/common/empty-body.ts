import type { NextFunction, Request, Response } from 'express';

/**
 * Express 5 leaves req.body undefined when a request carries none; handlers that
 * read fields from it would fail with a 500. As before, they get an empty object.
 */
export function emptyBody(req: Request, _res: Response, next: NextFunction) {
  req.body ??= {};
  next();
}
