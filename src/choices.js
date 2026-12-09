import { AGENTS } from './agents.js';

// What the engine picker lists, vendor by vendor: online services first, then
// the agents on this computer. Each choice maps onto the stored `engine` and,
// for agents, `agentId`, so settings saved before keep working.
export const ENGINE_CHOICES = [
  { id: 'google', group: 'online', engine: 'google', glyph: '译' },
  { id: 'openai', group: 'online', engine: 'openai', icon: 'openai' },
  { id: 'custom', group: 'online', engine: 'custom', glyph: '{ }' },
  ...Object.keys(AGENTS).map((id) => ({ id: `agent:${id}`, group: 'agent', engine: 'agent', agentId: id, icon: id })),
  { id: 'agent:custom', group: 'agent', engine: 'agent', agentId: 'custom', glyph: '>_' },
];

export const CHOICE_GROUPS = ['online', 'agent'];

export const choiceId = (settings) => (settings.engine === 'agent' ? `agent:${settings.agentId}` : settings.engine);

export const choiceById = (id) => ENGINE_CHOICES.find((choice) => choice.id === id) ?? ENGINE_CHOICES[0];

// The settings a choice stands for.
export const choiceSettings = (choice) => ({ engine: choice.engine, ...(choice.agentId ? { agentId: choice.agentId } : {}) });

export function choiceName(choice, t) {
  if (choice.engine === 'agent' && choice.agentId !== 'custom') return AGENTS[choice.agentId].name;
  return t(`choice.${choice.id}`);
}

export function choiceHint(choice, t) {
  if (choice.engine === 'agent' && choice.agentId !== 'custom') return AGENTS[choice.agentId].label;
  return t(`choice.${choice.id}.hint`);
}
