import { EngineError } from './engines.js';

const HOST = 'com.interline.bridge';
// The open port keeps the service worker and the agents running; let both go
// once translation has been idle for a while.
const IDLE_MS = 5 * 60_000;

// The service worker's line to bridge/host.mjs, which runs the local agents.
export class Bridge {
  constructor() {
    this.port = null;
    this.pending = new Map();
    this.nextId = 1;
  }

  connect() {
    if (this.port) return this.port;
    if (!chrome.runtime.connectNative) throw new EngineError('bridge', 'nativeMessaging is not available');
    const port = chrome.runtime.connectNative(HOST);
    port.onMessage.addListener((message) => {
      const waiter = this.pending.get(message?.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.error) waiter.reject(new EngineError(message.error.code ?? 'agent', message.error.message));
      else waiter.resolve(message);
    });
    port.onDisconnect.addListener(() => {
      // "Specified native messaging host not found." when it was never installed.
      const reason = chrome.runtime.lastError?.message ?? 'The bridge closed';
      if (this.port === port) this.port = null;
      for (const waiter of this.pending.values()) waiter.reject(new EngineError('bridge', reason));
      this.pending.clear();
    });
    this.port = port;
    return port;
  }

  request(message, timeoutMs) {
    const port = this.connect();
    clearTimeout(this.idleTimer);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new EngineError('timeout', `No answer from the bridge in ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
      const settle = (fn) => (value) => {
        clearTimeout(timer);
        if (!this.pending.size) this.idleTimer = setTimeout(() => this.close(), IDLE_MS);
        fn(value);
      };
      this.pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
      port.postMessage({ id, ...message });
    });
  }

  // Which agents the bridge can start: { version, agents: { kimi: { name, available, command } } }.
  hello() {
    return this.request({ type: 'hello' }, 10_000);
  }

  async prompt({ agent, command, text, timeoutMs = 120_000 }) {
    // Batches can wait in the bridge for a free agent session, so allow for that.
    const reply = await this.request({ type: 'prompt', agent, command, text, timeoutMs }, timeoutMs * 3);
    return reply.text;
  }

  close() {
    this.port?.disconnect();
    this.port = null;
  }
}
