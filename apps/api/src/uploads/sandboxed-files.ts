import type { ServerResponse } from 'http';

/**
 * Uploads are served from the platform's own origin. A file the browser can
 * run as a page (an HTML page attached by an admin, or an SVG/XML file
 * under a misleading name) would otherwise act with the signed-in member's
 * session. Such files get a sandbox policy without allow-same-origin: they
 * open as an isolated page with an opaque origin, their scripts and print
 * dialog work, but they cannot read the platform's cookies or storage or call
 * its API as the member. Documents, pictures, audio and video are left as
 * they are (a sandbox would stop the browser's PDF viewer).
 */
const INERT_FILES = /\.(pdf|docx?|xlsx?|pptx?|mp3|m4a|wav|mp4|m4v|mov|jpe?g|png|gif|webp)$/i;

export const UPLOAD_SANDBOX_POLICY =
  'sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads';

export function setUploadHeaders(res: ServerResponse, path: string): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (INERT_FILES.test(path)) return;
  res.setHeader('Content-Security-Policy', UPLOAD_SANDBOX_POLICY);
  // Signed links carry their signature in the query; keep it from fonts and other hosts the page loads.
  res.setHeader('Referrer-Policy', 'no-referrer');
}
