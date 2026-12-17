// webxdc stand-in inside the reviewer's emulator. Runs in the app's sandboxed frame (an
// opaque origin) and talks only to the reviewer page that embeds it, which relays updates
// between the two simulated chat members.
(() => {
  "use strict";
  if (window.webxdc && window.webxdc.__emulator) return;

  // An opaque origin has no storage; give each peer its own in-memory one so apps still start.
  for (const name of ["localStorage", "sessionStorage"]) {
    let ok = false;
    try { ok = !!window[name] && (window[name].length, true); } catch {}
    if (ok) continue;
    const m = new Map();
    const store = {
      getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null),
      setItem: (k, v) => void m.set(String(k), String(v)),
      removeItem: (k) => void m.delete(String(k)),
      clear: () => m.clear(),
      key: (i) => [...m.keys()][i] ?? null,
      get length() { return m.size; },
    };
    try { Object.defineProperty(window, name, { value: store, configurable: true }); } catch {}
  }

  const peer = location.pathname.split("/")[3] || "1";
  const NAMES = { 1: "Alice", 2: "Bob" };
  const pending = new Map();
  let listener = null, nextId = 0, rtListener = null;

  const post = (msg) => parent.postMessage({ __xdcEmu: true, ...msg }, "*");
  const call = (type, data) => new Promise((resolve) => { const id = ++nextId; pending.set(id, resolve); post({ type, id, ...data }); });

  window.addEventListener("message", (e) => {
    if (e.source !== parent || !e.data || !e.data.__xdcEmu) return;
    const m = e.data;
    if (m.type === "update" && listener) { try { listener(m.update); } catch (err) { console.error(err); } }
    else if (m.type === "reply" && pending.has(m.id)) { pending.get(m.id)(m.value); pending.delete(m.id); }
    else if (m.type === "realtime" && rtListener) rtListener(new Uint8Array(m.data));
  });
  window.addEventListener("error", (e) => post({ type: "error", message: String(e.message || e.error) }));
  window.addEventListener("unhandledrejection", (e) => post({ type: "error", message: "Unhandled rejection: " + String(e.reason && (e.reason.message || e.reason)) }));

  window.webxdc = {
    __emulator: true,
    selfAddr: `peer${peer}@emulator.invalid`,
    selfName: NAMES[peer] || `Peer ${peer}`,
    sendUpdateInterval: 1000,
    sendUpdateMaxSize: 128000,
    setUpdateListener(cb, serial = 0) { listener = cb; return call("listen", { serial }); },
    sendUpdate(update, descr) {
      // like messengers: updates are JSON, nothing else survives
      post({ type: "sendUpdate", update: JSON.parse(JSON.stringify(update)), descr });
    },
    getAllUpdates() { return call("getAll", {}); },
    joinRealtimeChannel() {
      post({ type: "rtJoin" });
      return {
        setListener(cb) { rtListener = cb; },
        send(data) { post({ type: "rtSend", data: Array.from(data) }); },
        leave() { rtListener = null; post({ type: "rtLeave" }); },
      };
    },
    sendToChat(message) { return call("sendToChat", { message }); },
    importFiles(filter) { return call("importFiles", { filter: filter || {} }); },
  };
})();
