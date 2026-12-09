// A minimal Agent Client Protocol client: JSON-RPC 2.0, one message per line,
// over the stdio of an agent process. Interline only ever asks an agent to
// write text, so it offers no file system or terminal, refuses every
// permission request, and stops a turn as soon as the agent starts a tool call.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export const PROTOCOL_VERSION = 1;
const AUTH_REQUIRED = -32000;
const METHOD_NOT_FOUND = -32601;
// Modes that let an agent read and answer but not change anything.
const QUIET_MODE = /^(plan|read[-_ ]?only|ask|chat)$/i;

export class AgentError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export class AcpAgent {
  constructor({ command, args = [], cwd, env = process.env, log = () => {}, clientInfo }) {
    this.command = command;
    this.args = args;
    this.cwd = cwd;
    this.env = env;
    this.log = log;
    this.clientInfo = clientInfo ?? { name: 'interline', version: '0' };
    this.nextId = 1;
    this.pending = new Map();
    this.turns = new Map();
    this.exited = null;
  }

  // Starts the agent and completes the ACP handshake.
  async start(timeoutMs = 30_000) {
    this.child = spawn(this.command, this.args, { cwd: this.cwd, env: this.env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.on('error', (err) => this.fail(new AgentError(err.code === 'ENOENT' ? 'agentMissing' : 'agent', err.message)));
    this.child.on('exit', (code, signal) =>
      this.fail(new AgentError('agent', `${this.command} exited (${signal ?? code}) ${this.stderrTail ?? ''}`.trim())),
    );
    this.child.stdin.on('error', () => {});
    this.child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      this.stderrTail = ((this.stderrTail ?? '') + text).slice(-600);
      this.log(`[${this.command}] ${text.trimEnd()}`);
    });
    createInterface({ input: this.child.stdout }).on('line', (line) => this.onLine(line));
    this.info = await this.request(
      'initialize',
      {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: this.clientInfo,
      },
      timeoutMs,
    );
    return this.info;
  }

  get alive() {
    return !this.exited;
  }

  fail(err) {
    if (this.exited) return;
    this.exited = err;
    for (const { reject } of this.pending.values()) reject(err);
    this.pending.clear();
    for (const turn of this.turns.values()) turn.reject(err);
    this.turns.clear();
  }

  send(message) {
    if (this.exited) return;
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  request(method, params, timeoutMs = 60_000) {
    if (this.exited) return Promise.reject(this.exited);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AgentError('timeout', `${method} took longer than ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => (clearTimeout(timer), resolve(value)),
        reject: (err) => (clearTimeout(timer), reject(err)),
      });
      this.send({ id, method, params });
    });
  }

  onLine(line) {
    // INTERLINE_ACP_TRACE=1 logs every message from the agent, to debug a new one.
    if (process.env.INTERLINE_ACP_TRACE) this.log(`[${this.command}] <- ${line.slice(0, 400)}`);
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this.log(`[${this.command}] not JSON: ${line.slice(0, 200)}`);
      return;
    }
    if (message.method) {
      if (message.id !== undefined) this.onRequest(message);
      else if (message.method === 'session/update') this.onUpdate(message.params);
      return;
    }
    const waiter = this.pending.get(message.id);
    if (!waiter) return;
    this.pending.delete(message.id);
    if (message.error) {
      const { code, message: text, data } = message.error;
      const detail = [text, typeof data === 'string' ? data : data?.message].filter(Boolean).join(': ');
      waiter.reject(new AgentError(code === AUTH_REQUIRED || /auth|login/i.test(detail) ? 'agentAuth' : 'agent', detail));
    } else {
      waiter.resolve(message.result ?? {});
    }
  }

  // Requests from the agent: permission is always refused, and the turn that
  // asked for it fails, since translating never needs a tool.
  onRequest({ id, method, params }) {
    if (method === 'session/request_permission') {
      const reject = params?.options?.find((option) => option.kind === 'reject_once' || option.kind === 'reject_always');
      this.send({
        id,
        result: { outcome: reject ? { outcome: 'selected', optionId: reject.optionId } : { outcome: 'cancelled' } },
      });
      this.stopTurn(params?.sessionId, 'asked for permission to use a tool');
      return;
    }
    this.send({ id, error: { code: METHOD_NOT_FOUND, message: `${method} is not offered by this client` } });
    this.stopTurn(params?.sessionId, `called ${method}`);
  }

  onUpdate(params) {
    const turn = this.turns.get(params?.sessionId);
    if (!turn) return;
    const update = params.update ?? {};
    if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
      turn.text += update.content.text;
    } else if (update.sessionUpdate === 'tool_call') {
      this.stopTurn(params.sessionId, `started a tool call (${update.title ?? update.kind ?? 'tool'})`);
    }
  }

  stopTurn(sessionId, why) {
    const turn = this.turns.get(sessionId);
    if (!turn) return;
    this.turns.delete(sessionId);
    this.send({ method: 'session/cancel', params: { sessionId } });
    turn.reject(new AgentError('agentTool', `The agent ${why}; Interline stopped it.`));
  }

  async newSession(cwd) {
    const session = await this.request('session/new', { cwd, mcpServers: [] });
    const quiet = session.modes?.availableModes?.find((mode) => QUIET_MODE.test(mode.id) || QUIET_MODE.test(mode.name ?? ''));
    if (quiet && quiet.id !== session.modes.currentModeId) {
      await this.request('session/set_mode', { sessionId: session.sessionId, modeId: quiet.id }).catch((err) =>
        this.log(`[${this.command}] set_mode ${quiet.id}: ${err.message}`),
      );
    }
    return session.sessionId;
  }

  // Sends one prompt and resolves with the agent's reply text.
  prompt(sessionId, text, timeoutMs = 120_000) {
    if (this.exited) return Promise.reject(this.exited);
    return new Promise((resolve, reject) => {
      const turn = { text: '', reject };
      this.turns.set(sessionId, turn);
      this.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }, timeoutMs).then(
        (result) => {
          if (this.turns.get(sessionId) !== turn) return;
          this.turns.delete(sessionId);
          if (result.stopReason && result.stopReason !== 'end_turn') {
            reject(new AgentError('agent', `The agent stopped: ${result.stopReason}`));
          } else if (!turn.text.trim()) {
            // Kimi CLI, for one, ends the turn quietly when its login has expired.
            reject(new AgentError('agentEmpty', 'The agent ended its turn without any text; it may need to sign in again'));
          } else {
            resolve(turn.text);
          }
        },
        (err) => {
          if (this.turns.get(sessionId) !== turn) return;
          this.turns.delete(sessionId);
          if (err.code === 'timeout') this.send({ method: 'session/cancel', params: { sessionId } });
          reject(err);
        },
      );
    });
  }

  close() {
    this.fail(new AgentError('agent', 'closed'));
    this.child?.kill();
  }
}
