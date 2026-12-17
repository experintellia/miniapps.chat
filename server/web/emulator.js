"use strict";
// Two-peer webxdc emulator for the reviewer page. Each peer is a sandboxed iframe without
// allow-same-origin; this page is the "chat" that numbers updates and hands them to both.
// Messages are accepted only from the two frames we created.

class Emulator {
  constructor(root, base, log) {
    this.root = root;
    this.base = base;
    this.logEl = log;
    this.peers = [];
    this.reset(false);
    window.addEventListener("message", (e) => this.onMessage(e));
  }

  reset(reload = true) {
    this.updates = [];
    this.serial = 0;
    for (const p of this.peers) { p.queue = []; p.listening = false; p.rt = false; }
    if (reload) { this.logEl.replaceChildren(); this.peers.forEach((p) => this.load(p)); }
  }

  mount() {
    this.root.replaceChildren();
    this.peers = [1, 2].map((n) => {
      const name = n === 1 ? "Alice" : "Bob";
      const frame = h("iframe", {
        title: `${name}'s view`,
        // no allow-same-origin: the app gets an opaque origin, no cookies, no access to this page
        sandbox: "allow-scripts allow-forms allow-modals",
        allow: "clipboard-write",
        referrerpolicy: "no-referrer",
      });
      const online = h("input", { type: "checkbox", checked: true });
      const peer = { n, name, frame, online: true, queue: [], listening: false, rt: false };
      online.addEventListener("change", () => this.setOnline(peer, online.checked));
      const box = h("div", { class: "peer" },
        h("div", { class: "peer-head" }, h("span", {}, name),
          h("label", { class: "small muted", style: "display:flex;gap:6px;align-items:center;font-weight:400" }, online, "online"),
          h("button", { class: "btn small ghost", type: "button", onclick: () => this.load(peer) }, "Reload")),
        frame);
      peer.box = box;
      this.root.append(box);
      return peer;
    });
    this.peers.forEach((p) => this.load(p));
  }

  load(peer) {
    peer.listening = false;
    peer.rt = false;
    peer.frame.src = `${this.base}/${peer.n}/index.html?t=${Date.now()}`;
  }

  setOnline(peer, on) {
    peer.online = on;
    peer.box.classList.toggle("offline", !on);
    this.log(peer, on ? "online: receives what it missed" : "offline: updates wait until it's back");
    if (on) { const q = peer.queue; peer.queue = []; q.forEach((u) => this.deliver(peer, u)); }
  }

  send(peer, msg) { peer.frame.contentWindow?.postMessage({ __xdcEmu: true, ...msg }, "*"); }

  deliver(peer, update) {
    if (!peer.listening) return; // it gets everything when it calls setUpdateListener
    if (!peer.online) { peer.queue.push(update); return; }
    this.send(peer, { type: "update", update: { ...update, max_serial: this.serial } });
  }

  log(peer, text, kind = "") {
    const line = h("div", { class: kind }, h("span", { class: "who" }, `${new Date().toLocaleTimeString()} ${peer ? peer.name : "chat"}: `), text);
    this.logEl.prepend(line);
    while (this.logEl.childElementCount > 300) this.logEl.lastChild.remove();
  }

  short(v) {
    const s = typeof v === "string" ? v : JSON.stringify(v);
    return s.length > 240 ? s.slice(0, 240) + "…" : s;
  }

  async onMessage(e) {
    const peer = this.peers.find((p) => p.frame.contentWindow === e.source);
    if (!peer || !e.data || !e.data.__xdcEmu) return;
    const m = e.data;
    switch (m.type) {
      case "listen": {
        peer.listening = true;
        for (const u of this.updates) if (u.serial > (m.serial || 0)) this.deliver(peer, u);
        this.send(peer, { type: "reply", id: m.id });
        break;
      }
      case "getAll":
        this.send(peer, { type: "reply", id: m.id, value: this.updates.map((u) => ({ ...u, max_serial: this.serial })) });
        break;
      case "sendUpdate": {
        const u = { ...m.update, serial: ++this.serial };
        const size = JSON.stringify(m.update).length;
        this.updates.push(u);
        this.log(peer, `sendUpdate #${u.serial} (${size} bytes)${u.info ? ` · info: “${u.info}”` : ""}${u.notify ? " · notify" : ""}${u.summary ? ` · summary: ${u.summary}` : ""} ${this.short(u.payload)}`,
          size > 128000 ? "msg warn" : "");
        if (u.document) this.log(peer, `document title: ${u.document}`);
        this.peers.forEach((p) => this.deliver(p, u));
        break;
      }
      case "rtJoin": peer.rt = true; this.log(peer, "joined the realtime channel"); break;
      case "rtLeave": peer.rt = false; this.log(peer, "left the realtime channel"); break;
      case "rtSend":
        for (const p of this.peers) if (p !== peer && p.rt && p.online) this.send(p, { type: "realtime", data: m.data });
        this.log(peer, `realtime ${m.data.length} bytes`);
        break;
      case "sendToChat":
        this.log(peer, `sendToChat ${this.short({ text: m.message?.text, file: m.message?.file && { name: m.message.file.name, type: m.message.file.type } })}`, "msg warn");
        this.send(peer, { type: "reply", id: m.id });
        break;
      case "importFiles": {
        this.log(peer, `importFiles ${this.short(m.filter)}`, "msg warn");
        const files = await this.pickFiles(m.filter);
        this.send(peer, { type: "reply", id: m.id, value: files });
        break;
      }
      case "error": this.log(peer, `error: ${m.message}`, "msg error"); break;
    }
  }

  pickFiles(filter) {
    return new Promise((resolve) => {
      const accept = [...(filter.extensions || []), ...(filter.mimeTypes || [])].join(",");
      const input = h("input", { type: "file", accept, multiple: !!filter.multiple });
      input.addEventListener("change", () => resolve([...input.files]));
      input.addEventListener("cancel", () => resolve([]));
      input.click();
    });
  }
}
