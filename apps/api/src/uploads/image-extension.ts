/**
 * The /uploads static route serves a file by its extension, so a picture
 * stored under its sender's name ("photo.png.svg", "x.html") would open as a
 * page on the platform's address. Pictures are stored with the extension of
 * the type their content was checked against instead.
 */
const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

export function imageExtension(mimetype: string): string {
  const ext = IMAGE_EXTENSIONS[mimetype];
  if (!ext) throw new Error(`Not an allowed image type: ${mimetype}`);
  return ext;
}

/** "Foto.final.PNG.svg" → "Foto.final.PNG.jpg" for an image/jpeg upload. */
export function withImageExtension(name: string, mimetype: string): string {
  const dot = name.lastIndexOf('.');
  return (dot > 0 ? name.slice(0, dot) : name) + imageExtension(mimetype);
}
