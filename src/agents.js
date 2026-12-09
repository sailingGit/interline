// Coding agents that speak the Agent Client Protocol (ACP) over stdio. The
// extension cannot start programs, so the local bridge in bridge/ runs them.
// Each agent lists the commands that start its ACP server, tried in order; the
// first one found on PATH is used.
export const AGENTS = {
  kimi: {
    name: 'Kimi CLI',
    label: 'kimi acp',
    commands: [
      ['kimi', ['acp']],
      ['kimi-cli', ['acp']],
    ],
    login: 'kimi',
  },
  codex: {
    name: 'Codex',
    label: 'codex-acp',
    // Read-only sandbox, and every command needs approval, which the bridge
    // refuses. Translating needs little reasoning, and a newer effort level in
    // the user's config.toml can be one the adapter does not know yet.
    commands: [
      [
        'codex-acp',
        ['-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="untrusted"', '-c', 'model_reasoning_effort="low"'],
      ],
    ],
    login: 'codex login',
  },
  agy: {
    name: 'Antigravity (agy)',
    label: 'agy acp',
    commands: [['agy', ['acp']]],
    login: 'agy',
  },
};

export const AGENT_IDS = Object.keys(AGENTS);

// A custom agent is a command line typed in settings, split on spaces, with
// "double quotes" around an argument that has spaces in it.
export function parseCommandLine(line) {
  const parts = [];
  const pattern = /"([^"]*)"|(\S+)/g;
  for (let match = pattern.exec(line ?? ''); match; match = pattern.exec(line)) parts.push(match[1] ?? match[2]);
  return parts.length ? { command: parts[0], args: parts.slice(1) } : null;
}
