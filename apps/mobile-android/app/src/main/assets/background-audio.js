// The native shell only retains a foreground service while an audio element
// is playing. The WebView remains the sole player (including its signed URL,
// progress and existing Media Session); no second stream is opened.
(() => {
  if (window !== window.top || typeof SquareAudio === 'undefined') return;
  const active = new Set();
  let announced = false;
  const publish = () => {
    for (const audio of active) {
      if (!audio.isConnected || audio.paused || audio.ended) active.delete(audio);
    }
    const playing = active.size > 0;
    if (playing !== announced) {
      announced = playing;
      SquareAudio.postMessage(playing ? 'playing' : 'idle');
    }
  };
  document.addEventListener('play', (event) => {
    if (!(event.target instanceof HTMLAudioElement) || !event.isTrusted) return;
    active.add(event.target);
    publish();
  }, true);
  for (const event of ['pause', 'ended', 'emptied', 'error']) {
    document.addEventListener(event, (e) => {
      if (!active.has(e.target)) return;
      active.delete(e.target);
      publish();
    }, true);
  }
  // React may detach the previous player without emitting a pause event.
  new MutationObserver(publish).observe(document, { childList: true, subtree: true });
  window.addEventListener('pagehide', () => {
    active.clear();
    publish();
  });
})();
