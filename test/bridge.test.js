import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOST = fileURLToPath(new URL('../bridge/host.mjs', import.meta.url));
const MOCK = fileURLToPath(new URL('./fixtures/mock-agent.mjs', import.meta.url));
let dir;
const hosts = new Set();

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'interline-bridge-'));
  // Only "codex-acp" is installed, and it is the mock agent.
  await writeFile(join(dir, 'codex-acp'), `#!/bin/sh\nexec "${process.execPath}" "${MOCK}" "$@"\n`);
  await chmod(join(dir, 'codex-acp'), 0o755);
});
after(async () => {
  for (const child of hosts) child.kill();
  await rm(dir, { recursive: true, force: true });
});

// The agent writes its log after it answers, so wait for the line.
async function eventually(read, pattern) {
  for (let i = 0; i < 50; i++) {
    const text = await read();
    if (pattern.test(text)) return text;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(await read(), pattern);
}

// Starts the host the way Chrome does and speaks its length-prefixed JSON.
function startHost(env = {}) {
  const agentLog = join(dir, `agent-${Math.random().toString(36).slice(2)}.log`);
  const child = spawn(process.execPath, [HOST], {
    env: { PATH: `${dir}:/usr/bin:/bin`, MOCK_AGENT_LOG: agentLog, INTERLINE_BRIDGE_LOG: join(dir, 'bridge.log'), ...env },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  hosts.add(child);
  child.on('exit', () => hosts.delete(child));
  const waiting = new Map();
  let buffer = Buffer.alloc(0);
  let nextId = 1;
  child.stdout.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32LE(0)) {
      const length = buffer.readUInt32LE(0);
      const message = JSON.parse(buffer.subarray(4, 4 + length));
      buffer = buffer.subarray(4 + length);
      waiting.get(message.id)?.(message);
    }
  });
  return {
    agentLog: () => readFile(agentLog, 'utf8').catch(() => ''),
    send(message) {
      const id = nextId++;
      const body = Buffer.from(JSON.stringify({ id, ...message }));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.length);
      child.stdin.write(Buffer.concat([header, body]));
      return new Promise((resolve) => waiting.set(id, resolve));
    },
    close: () => new Promise((resolve) => child.on('exit', resolve) && child.stdin.end()),
  };
}

const prompt = (strings) => `Translate these.\n<strings>\n${JSON.stringify(strings)}\n</strings>`;

test('hello reports which agents are installed', async () => {
  const host = startHost();
  const reply = await host.send({ type: 'hello' });
  assert.match(reply.version, /^\d+\.\d+\.\d+$/);
  assert.equal(reply.agents.codex.available, true);
  assert.match(reply.agents.codex.command, /^codex-acp /);
  for (const id of ['kimi', 'agy']) assert.equal(reply.agents[id].available, false, id);
  await host.close();
});

test('a prompt runs on the agent read-only, and sessions are reused', async () => {
  const host = startHost();
  const first = await host.send({ type: 'prompt', agent: 'codex', text: prompt(['Hello']) });
  assert.match(first.text, /"\[agent\] Hello"/);
  const second = await host.send({ type: 'prompt', agent: 'codex', text: prompt(['Bye']) });
  assert.match(second.text, /"\[agent\] Bye"/);
  const log = await host.agentLog();
  assert.match(log, /initialize {"fs":{"readTextFile":false,"writeTextFile":false},"terminal":false}/);
  assert.match(log, /session\/set_mode plan/);
  assert.equal(log.match(/session\/new/g).length, 1);
  await host.close();
});

test('an agent that starts a tool call is stopped and its turn fails', async () => {
  const host = startHost();
  const reply = await host.send({ type: 'prompt', agent: 'codex', text: prompt(['Please USE A TOOL now']) });
  assert.equal(reply.error.code, 'agentTool');
  await eventually(host.agentLog, /cancelled true/);
  // The agent keeps working for the next batch.
  const next = await host.send({ type: 'prompt', agent: 'codex', text: prompt(['Fine']) });
  assert.match(next.text, /\[agent\] Fine/);
  await host.close();
});

test('permission requests are refused', async () => {
  const host = startHost();
  const reply = await host.send({ type: 'prompt', agent: 'codex', text: prompt(['ASK PERMISSION to run curl']) });
  assert.equal(reply.error.code, 'agentTool');
  await eventually(host.agentLog, /permission answer {"outcome":{"outcome":"selected","optionId":"no"}}/);
  await host.close();
});

test('an agent that needs a login, and one that is not installed, fail with their own codes', async () => {
  const host = startHost({ MOCK_AGENT_AUTH: '1' });
  assert.equal((await host.send({ type: 'prompt', agent: 'codex', text: prompt(['Hi']) })).error.code, 'agentAuth');
  assert.equal((await host.send({ type: 'prompt', agent: 'kimi', text: prompt(['Hi']) })).error.code, 'agentMissing');
  await host.close();
});

test('a custom agent runs the command line from settings', async () => {
  const host = startHost();
  const reply = await host.send({
    type: 'prompt',
    agent: 'custom',
    command: `"${process.execPath}" "${MOCK}"`,
    text: prompt(['Custom']),
  });
  assert.match(reply.text, /\[agent\] Custom/);
  await host.close();
});
