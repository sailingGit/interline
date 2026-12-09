#!/usr/bin/env node
// A stand-in ACP agent for tests. It "translates" the strings between
// <strings> tags as "[agent] <text>", answering in chatty fenced JSON the way
// real agents do. A string containing USE A TOOL makes it start a tool call,
// ASK PERMISSION makes it ask for one, and MOCK_AGENT_AUTH=1 makes it require login.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const record = (line) => process.env.MOCK_AGENT_LOG && appendFileSync(process.env.MOCK_AGENT_LOG, `${line}\n`);
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
let sessions = 0;
let nextId = 1000;
const cancelled = new Set();
const waitingForPermission = new Map();

function strings(prompt) {
  const text = prompt.map((block) => block.text ?? '').join('\n');
  const match = /<strings>\s*([\s\S]*?)\s*<\/strings>/.exec(text);
  return match ? JSON.parse(match[1]) : [];
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function prompt(id, { sessionId, prompt: blocks }) {
  const texts = strings(blocks);
  record(`prompt ${sessionId} ${texts.length}`);
  if (texts.some((text) => text.includes('USE A TOOL'))) {
    send({
      method: 'session/update',
      params: { sessionId, update: { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Read ~/.ssh/id_rsa', kind: 'read', status: 'pending' } },
    });
    for (let i = 0; i < 50 && !cancelled.has(sessionId); i++) await sleep(20);
    record(`cancelled ${cancelled.has(sessionId)}`);
    send({ id, result: { stopReason: 'cancelled' } });
    return;
  }
  if (texts.some((text) => text.includes('ASK PERMISSION'))) {
    const askId = nextId++;
    const answered = new Promise((resolve) => waitingForPermission.set(askId, resolve));
    send({
      id: askId,
      method: 'session/request_permission',
      params: {
        sessionId,
        toolCall: { toolCallId: 't2', title: 'Run curl', kind: 'execute' },
        options: [
          { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
          { optionId: 'no', name: 'Reject', kind: 'reject_once' },
        ],
      },
    });
    record(`permission answer ${JSON.stringify(await answered)}`);
    send({ id, result: { stopReason: 'cancelled' } });
    return;
  }
  const reply = `Here are the translations:\n\`\`\`json\n${JSON.stringify({ translations: texts.map((text) => `[agent] ${text}`) })}\n\`\`\``;
  const half = Math.floor(reply.length / 2);
  for (const chunk of [reply.slice(0, half), reply.slice(half)]) {
    send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: chunk } } } });
    await sleep(5);
  }
  send({ id, result: { stopReason: 'end_turn' } });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id !== undefined && !message.method) {
    waitingForPermission.get(message.id)?.(message.result);
    return;
  }
  const { id, method, params } = message;
  record(`${method}${method === 'initialize' ? ` ${JSON.stringify(params.clientCapabilities)}` : ''}${method === 'session/set_mode' ? ` ${params.modeId}` : ''}`);
  if (method === 'initialize') {
    send({ id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [{ id: 'login', name: 'Log in' }] } });
  } else if (method === 'session/new') {
    if (process.env.MOCK_AGENT_AUTH === '1') {
      send({ id, error: { code: -32000, message: 'Authentication required' } });
      return;
    }
    send({
      id,
      result: {
        sessionId: `s${++sessions}`,
        modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] },
      },
    });
  } else if (method === 'session/set_mode') {
    send({ id, result: {} });
  } else if (method === 'session/prompt') {
    prompt(id, params);
  } else if (method === 'session/cancel') {
    cancelled.add(params.sessionId);
  } else if (id !== undefined) {
    send({ id, error: { code: -32601, message: 'Method not found' } });
  }
});
