import { AGENTS, parseCommandLine } from './agents.js';
import { DISPLAY_STYLES, LANGUAGES, loadSettings, translator, uiLanguage } from './i18n.js';

const $ = (id) => document.getElementById(id);
const TEXT_FIELDS = ['targetLanguage', 'displayStyle', 'selectionMode', 'engine', 'openaiKey', 'openaiModel', 'customBaseUrl', 'customKey', 'customModel', 'agentId', 'agentCommand'];
const ENGINES = ['google', 'openai', 'custom', 'agent'];
const CHECKS = ['youtubeSubtitles', 'autoPause', 'floatingButton'];
let t = translator('en');

for (const [code, { label }] of Object.entries(LANGUAGES)) $('targetLanguage').add(new Option(label, code));

// The page follows the language picked here, before it is even saved.
function localize() {
  const language = uiLanguage($('targetLanguage').value);
  t = translator(language);
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
  document.title = t('options.title');
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  const style = $('displayStyle').value;
  $('displayStyle').replaceChildren(...DISPLAY_STYLES.map((s) => new Option(t(`style.${s}`), s)));
  $('displayStyle').value = style || 'faded';
  const engine = $('engine').value;
  $('engine').replaceChildren(...ENGINES.map((e) => new Option(t(`engine.${e}`), e)));
  $('engine').value = engine || 'google';
  renderAgents();
  $('agentState').textContent = '';
  $('saved').textContent = '';
}

// One row per agent: its logo, name, command, and after a check whether it is installed.
function renderAgents() {
  const rows = [...Object.entries(AGENTS), ['custom', { name: t('agent.custom'), label: t('agent.customHint') }]];
  $('agentList').replaceChildren(
    ...rows.map(([id, agent]) => {
      const row = document.createElement('label');
      row.className = 'agent';
      row.dataset.agent = id;
      const radio = Object.assign(document.createElement('input'), { type: 'radio', name: 'agent', value: id });
      radio.checked = id === ($('agentId').value || 'kimi');
      radio.addEventListener('change', () => {
        $('agentId').value = id;
        showEngineFields();
      });
      let logo;
      if (id === 'custom') {
        logo = Object.assign(document.createElement('span'), { className: 'agent-glyph', textContent: '>_' });
      } else {
        logo = Object.assign(document.createElement('img'), { src: `icons/agents/${id}.png`, alt: '' });
      }
      const text = document.createElement('span');
      text.append(
        Object.assign(document.createElement('span'), { className: 'agent-name', textContent: agent.name }),
        Object.assign(document.createElement('span'), { className: 'agent-command', textContent: agent.label }),
      );
      const status = Object.assign(document.createElement('span'), { className: 'agent-status' });
      row.append(radio, logo, text, status);
      return row;
    }),
  );
}

function showEngineFields() {
  for (const el of document.querySelectorAll('[data-engine]')) el.hidden = el.dataset.engine !== $('engine').value;
  $('agentCommandRow').hidden ||= $('agentId').value !== 'custom';
}

// Asks the bridge which agents it can start, or shows how to install it.
async function checkAgents() {
  $('agentState').textContent = t('options.checking');
  for (const status of document.querySelectorAll('.agent-status')) status.textContent = '';
  $('agentSetup').hidden = true;
  const reply = await chrome.runtime.sendMessage({ type: 'agentStatus' }).catch((err) => ({ error: 'bridge', detail: err.message }));
  if (!reply || reply.error) {
    const code = reply?.error ?? 'bridge';
    $('agentState').textContent = code === 'bridge' ? t('options.bridgeMissing') : t(`error.${code}`);
    $('setupCommand').textContent = `npm run bridge:install -- --id ${chrome.runtime.id}`;
    $('agentSetup').hidden = false;
    return;
  }
  $('agentState').textContent = t('options.bridgeOk', { version: reply.version });
  for (const [id, agent] of Object.entries(reply.agents)) {
    const status = document.querySelector(`.agent[data-agent="${id}"] .agent-status`);
    if (!status) continue;
    status.className = `agent-status ${agent.available ? 'ready' : 'missing'}`;
    status.textContent = t(agent.available ? 'options.agentReady' : 'options.agentNotFound');
    status.title = agent.command;
  }
}

// Must stay in the click's task: Chrome only prompts during a user gesture.
async function customSetupError() {
  if (!$('customModel').value.trim()) return t('options.needModel');
  let origin;
  try {
    const { protocol, hostname } = new URL($('customBaseUrl').value.trim());
    if (!/^https?:$/.test(protocol)) return t('options.badUrl');
    origin = `${protocol}//${hostname}/*`;
  } catch {
    return t('options.badUrl');
  }
  return (await chrome.permissions.request({ origins: [origin] })) ? null : t('options.noAccess');
}

$('targetLanguage').addEventListener('change', localize);
$('engine').addEventListener('change', showEngineFields);
$('checkAgent').addEventListener('click', checkAgents);

loadSettings().then((settings) => {
  const later = ['displayStyle', 'engine', 'agentId'];
  for (const field of TEXT_FIELDS) {
    if (!later.includes(field)) $(field).value = settings[field] ?? '';
  }
  localize();
  for (const field of later) $(field).value = settings[field];
  renderAgents();
  for (const field of CHECKS) $(field).checked = settings[field];
  $('alwaysSites').value = settings.alwaysSites.join('\n');
  showEngineFields();
});

$('save').addEventListener('click', async () => {
  const needsCommand = $('engine').value === 'agent' && $('agentId').value === 'custom' && !parseCommandLine($('agentCommand').value);
  const error = needsCommand ? t('options.needCommand') : $('engine').value === 'custom' ? await customSetupError() : null;
  if (error) {
    $('saved').textContent = error;
    return;
  }
  const values = Object.fromEntries(TEXT_FIELDS.map((field) => [field, $(field).value.trim()]));
  for (const field of CHECKS) values[field] = $(field).checked;
  values.alwaysSites = [
    ...new Set(
      $('alwaysSites')
        .value.split(/\s+/)
        .map((line) => line.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase())
        .filter(Boolean),
    ),
  ];
  await chrome.storage.local.set(values);
  $('saved').textContent = t('options.saved');
});
