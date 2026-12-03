// Embedded A4G pages render node details directly into the existing workbench.
// Standalone and third-party frames keep their own inspector.
(() => {
  if (new URLSearchParams(location.search).get('embed') !== '1') return;
  const workspace = window.frameElement?.closest('.immersive');
  const host = workspace?.querySelector('[data-wave-details]');
  const log = workspace?.querySelector('[data-wave-event-log]');
  if (!host || !log) return;

  host.replaceChildren();
  log.replaceChildren();
  document.documentElement.classList.add('workbench-inspector');
  window.waveInspector = {
    find(selector) {
      if (selector === '#details') return host;
      if (selector === '#db-field-detail') return host.querySelector(selector);
      return null;
    },
    selected(id, name, reveal = true) {
      host.dispatchEvent(new CustomEvent('wave-node-selected', {detail: {id, name, reveal}}));
    },
  };
  window.waveInspector.selected(null, '');

  // Only log entries are copied. Interactive fields and links are rendered
  // once by wave.js in the live details host, retaining their normal handlers.
  const events = document.getElementById('events');
  const observer = new MutationObserver(records => {
    for (const r of records) {
      for (const entry of r.addedNodes) {
        if (entry.nodeType === 1) log.append(entry.cloneNode(true));
      }
    }
  });
  observer.observe(events, {childList: true});
  window.addEventListener('pagehide', () => observer.disconnect(), {once: true});
})();
