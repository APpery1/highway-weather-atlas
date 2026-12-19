export async function supports(sdk, name) {
  try { return typeof sdk?.[name] === 'function' && await sdk.isSupport(name); }
  catch { return false; }
}

export function createContainer(sdk, style, onChange) {
  let disposed = false, off, enabled = false, active = false, revision = 0;
  const edges = ['top', 'right', 'bottom', 'left'];
  function receive(state) {
    if (disposed || !state) return;
    revision++;
    for (const edge of edges) {
      const px = state.safeArea?.[edge];
      if (Number.isFinite(px) && px >= 0) style.setProperty('--safe-' + edge, px + 'px');
    }
    active = state.immersive === true;
    onChange();
  }
  async function init() {
    if (!sdk) return;
    const [listen, get, set] = await Promise.all(['onContainerChange', 'getContainerState', 'setContainerMode'].map(k => supports(sdk, k)));
    if (disposed) return;
    if (listen) {
      try { off = sdk.onContainerChange(receive); } catch { /* Older host. */ }
    }
    enabled = set && typeof off === 'function';
    onChange();
    if (get) {
      const start = revision;
      try {
        const state = await sdk.getContainerState();
        if (revision === start) receive(state);
      } catch { /* Use notifications or CSS env() in a browser. */ }
    }
  }
  const ready = init();
  return {
    ready,
    get enabled() { return enabled; },
    get active() { return active; },
    request(enter) {
      if (!enabled || disposed) return false;
      try {
        // Completion is not confirmation. Only receive() changes the indicator.
        sdk.setContainerMode({ orientation: enter ? 'landscape' : 'auto', immersive: enter }).catch(() => {});
        return true;
      } catch { return false; }
    },
    dispose() {
      disposed = true;
      off?.();
      for (const edge of edges) style.removeProperty('--safe-' + edge);
    }
  };
}
