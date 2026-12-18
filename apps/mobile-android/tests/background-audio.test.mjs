import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const source = readFileSync(new URL('../app/src/main/assets/background-audio.js', import.meta.url), 'utf8');

function harness({ mainFrame = true, bridge = true } = {}) {
  const messages = [];
  const events = new Map();
  const windowEvents = new Map();
  let mutation;
  class Audio {
    paused = true;
    ended = false;
    isConnected = true;
  }
  const window = { addEventListener: (name, callback) => windowEvents.set(name, callback) };
  window.top = mainFrame ? window : {};
  vm.runInNewContext(source, {
    window,
    ...(bridge ? { SquareAudio: { postMessage: (message) => messages.push(message) } } : {}),
    HTMLAudioElement: Audio,
    document: { addEventListener: (name, callback) => events.set(name, callback) },
    MutationObserver: class { constructor(callback) { mutation = callback; } observe() {} },
  });
  return {
    Audio, messages, events, windowEvents,
    emit: (name, target, isTrusted = true) => events.get(name)?.({ target, isTrusted }),
    mutate: () => mutation?.(),
  };
}

test('only actual trusted audio playback starts native retention; window backgrounding does nothing', () => {
  const h = harness();
  const audio = new h.Audio();
  h.emit('play', audio);
  h.emit('play', { paused: false, isConnected: true });
  audio.paused = false;
  h.emit('play', audio, false);
  assert.deepEqual(h.messages, []);
  h.emit('play', audio);
  h.mutate();
  h.windowEvents.get('blur')?.();
  h.emit('visibilitychange', audio);
  h.windowEvents.get('focus')?.();
  assert.deepEqual(h.messages, ['playing']);
  audio.paused = true;
  h.emit('pause', audio);
  h.mutate();
  assert.deepEqual(h.messages, ['playing', 'idle']);
});

test('end, error, emptied, detached player and complete page navigation end retention', () => {
  for (const reason of ['ended', 'error', 'emptied', 'detached', 'pagehide']) {
    const h = harness();
    const audio = new h.Audio();
    audio.paused = false;
    h.emit('play', audio);
    if (reason === 'detached') { audio.isConnected = false; h.mutate(); }
    else if (reason === 'pagehide') h.windowEvents.get('pagehide')();
    else h.emit(reason, audio);
    assert.deepEqual(h.messages, ['playing', 'idle'], reason);
  }
});

test('one stream ending does not stop retention for another active audio element', () => {
  const h = harness();
  const first = new h.Audio();
  const second = new h.Audio();
  first.paused = second.paused = false;
  h.emit('play', first);
  h.emit('play', second);
  first.paused = true;
  h.emit('pause', first);
  assert.deepEqual(h.messages, ['playing']);
  second.paused = true;
  h.emit('pause', second);
  assert.deepEqual(h.messages, ['playing', 'idle']);
});

test('bridge is inert in subframes or on unsupported WebViews', () => {
  assert.equal(harness({ mainFrame: false }).events.size, 0);
  assert.equal(harness({ bridge: false }).events.size, 0);
});
