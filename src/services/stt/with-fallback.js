// Uses `primary` (Chrome speech) and hands a source over to `backup` when it cannot work.
// Looks like a single speech engine to stt/service.js.
function withFallback(primary, backup, { onSwitch = () => {} } = {}) {
  const engines = new Map(); // source -> the engine running it

  function start(source, callbacks) {
    if (!primary.isSupported()) {
      engines.set(source, backup);
      onSwitch(source, "Google Chrome is not installed");
      return backup.start(source, callbacks);
    }
    engines.set(source, primary);
    return primary.start(source, {
      ...callbacks,
      onError: (message) => {
        if (engines.get(source) !== primary) return;
        if (!backup.isSupported()) return callbacks.onError?.(message);
        primary.stop(source);
        engines.set(source, backup);
        onSwitch(source, message);
        backup.start(source, callbacks);
      },
    });
  }

  function stop(source) {
    for (const name of source ? [source] : [...engines.keys()]) {
      engines.get(name)?.stop(name);
      engines.delete(name);
    }
  }

  return {
    isSupported: () => primary.isSupported() || backup.isSupported(),
    isActive: (source) => (source ? engines.has(source) : engines.size > 0),
    start,
    feed: (source, samples) => engines.get(source)?.feed(source, samples),
    stop,
    dispose() {
      engines.clear();
      primary.dispose();
      backup.dispose();
    },
  };
}

module.exports = { withFallback };
