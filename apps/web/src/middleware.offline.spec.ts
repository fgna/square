import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { middleware } from './middleware';

const open = (path: string) => middleware(new NextRequest(`https://community.example.com${path}`));

describe('offline files', () => {
  it.each(['/plugin-offline/game/index.html', '/plugin-offline/game/manifest.json', '/offline-session.js'])('%s needs no session and allows no inline script', (path) => {
    const response = open(path);
    expect(response.headers.get('location')).toBeNull();
    const script = response.headers.get('Content-Security-Policy')!.split('; ').find((d) => d.startsWith('script-src'));
    expect(script).toBe("script-src 'self'");
  });

  it('every file the worker needs to install exists', () => {
    const dir = join(__dirname, '../public');
    const worker = readFileSync(join(dir, 'sw.js'), 'utf8');
    for (const file of ['/offline.html', '/offline.css', '/offline-session.js']) {
      expect(worker).toContain(`'${file}'`);
      expect(existsSync(join(dir, file))).toBe(true);
    }
  });
});
