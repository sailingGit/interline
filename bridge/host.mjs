// Native messaging host: Chrome starts it when the extension connects and talks
// to it over stdio, each message a 32-bit length followed by JSON. It keeps one
// ACP agent process per agent, with a few reusable sessions each.
import { accessSync, constants, createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENTS, parseCommandLine } from '../src/agents.js';
import { AcpAgent, AgentError } from './acp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')).version;
// Agents run in an empty folder, so there is no project for them to look at.
const WORKDIR = join(tmpdir(), 'interline-agent');
const SESSIONS_PER_AGENT = 2;
// A session is reused for a few batches, then replaced so its history stays short.
const TURNS_PER_SESSION = 8;

mkdirSync(WORKDIR, { recursive: true });
const logFile = createWriteStream(process.env.INTERLINE_BRIDGE_LOG ?? join(tmpdir(), 'interline-bridge.log'), { flags: 'w' });
const log = (line) => logFile.write(`${new Date().toISOString()} ${line}\n`);

function onPath(command) {
  const candidates = command.includes('/') ? [command] : (process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, command));
  for (const file of candidates) {
    try {
      accessSync(file, constants.X_OK);
      return file;
    } catch {}
  }
  return null;
}

// What to run for an agent id, or for the command line of a custom agent.
function resolve(agent, commandLine) {
  if (agent === 'custom') {
    const spec = parseCommandLine(commandLine);
    if (!spec) throw new AgentError('agentMissing', 'No command is set for the custom agent');
    const path = onPath(spec.command);
    if (!path) throw new AgentError('agentMissing', `${spec.command} was not found on PATH`);
    return { path, args: spec.args, name: spec.command };
  }
  const known = AGENTS[agent];
  if (!known) throw new AgentError('agentMissing', `Unknown agent ${agent}`);
  for (const [command, args] of known.commands) {
    const path = onPath(command);
    if (path) return { path, args, name: command };
  }
  throw new AgentError('agentMissing', `${known.commands.map(([command]) => command).join(' or ')} was not found on PATH`);
}

class Worker {
  constructor(spec) {
    this.spec = spec;
    this.idle = [];
    this.busy = 0;
    this.waiting = [];
  }

  async agent() {
    if (!this.ready || !this.acp.alive) {
      this.acp = new AcpAgent({
        command: this.spec.path,
        args: this.spec.args,
        cwd: WORKDIR,
        log,
        clientInfo: { name: 'interline', title: 'Interline', version: VERSION },
      });
      this.idle = [];
      const acp = this.acp;
      log(`starting ${this.spec.path} ${this.spec.args.join(' ')}`);
      this.ready = acp.start().catch((err) => {
        this.ready = null;
        acp.close();
        throw err;
      });
    }
    await this.ready;
    return this.acp;
  }

  async acquire() {
    if (this.busy < SESSIONS_PER_AGENT) {
      this.busy++;
      return;
    }
    await new Promise((resolve) => this.waiting.push(resolve));
  }

  release() {
    const next = this.waiting.shift();
    if (next) next();
    else this.busy--;
  }

  async run(text, timeoutMs) {
    await this.acquire();
    try {
      const acp = await this.agent();
      let session = this.idle.pop();
      if (!session || session.acp !== acp) session = { acp, id: await acp.newSession(WORKDIR), turns: 0 };
      const reply = await acp.prompt(session.id, text, timeoutMs);
      if (++session.turns < TURNS_PER_SESSION) this.idle.push(session);
      return reply;
    } finally {
      this.release();
    }
  }

  close() {
    this.acp?.close();
  }
}

const workers = new Map();

function workerFor(spec) {
  const key = JSON.stringify([spec.path, spec.args]);
  if (!workers.has(key)) workers.set(key, new Worker(spec));
  return workers.get(key);
}

function agentList() {
  return Object.fromEntries(
    Object.entries(AGENTS).map(([id, agent]) => {
      try {
        const spec = resolve(id);
        return [id, { name: agent.name, available: true, command: [spec.name, ...spec.args].join(' ') }];
      } catch {
        return [id, { name: agent.name, available: false, command: agent.commands[0].flat().join(' ') }];
      }
    }),
  );
}

async function handle(message) {
  if (message.type === 'hello') return { version: VERSION, agents: agentList() };
  if (message.type === 'prompt') {
    const spec = resolve(message.agent, message.command);
    const text = await workerFor(spec).run(message.text, message.timeoutMs ?? 120_000);
    return { text };
  }
  throw new AgentError('bridge', `Unknown message type ${message.type}`);
}

function post(message) {
  const body = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([header, body]));
}

let buffer = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length >= 4) {
    const length = buffer.readUInt32LE(0);
    if (buffer.length < 4 + length) break;
    const raw = buffer.subarray(4, 4 + length);
    buffer = buffer.subarray(4 + length);
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      continue;
    }
    handle(message).then(
      (result) => post({ id: message.id, ...result }),
      (err) => {
        log(`${message.type} failed: ${err.code ?? ''} ${err.message}`);
        post({ id: message.id, error: { code: err.code ?? 'bridge', message: err.message } });
      },
    );
  }
});

// Chrome closes stdin when the extension disconnects.
process.stdin.on('end', () => {
  for (const worker of workers.values()) worker.close();
  logFile.end(() => process.exit(0));
});
log(`bridge ${VERSION} started, PATH=${process.env.PATH}`);
