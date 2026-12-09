import { parseCommandLine } from './agents.js';
import { CHOICE_GROUPS, ENGINE_CHOICES, choiceHint, choiceId, choiceName } from './choices.js';
import { DISPLAY_STYLES, LANGUAGES, loadSettings, translator, uiLanguage } from './i18n.js';

const $ = (id) => document.getElementById(id);
const TEXT_FIELDS = ['targetLanguage', 'displayStyle', 'selectionMode', 'engine', 'openaiKey', 'openaiModel', 'customBaseUrl', 'customKey', 'customModel', 'agentId', 'agentCommand'];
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
  renderEngines();
  $('agentState').textContent = '';
  $('saved').textContent = '';
}

const el = (tag, props) => Object.assign(document.createElement(tag), props);

// Every engine is picked by vendor, in two groups: online services, then the
// agents on this computer. Agent rows show after a check whether they are installed.
function renderEngines() {
  const current = choiceId({ engine: $('engine').value || 'google', agentId: $('agentId').value || 'kimi' });
  $('engineList').replaceChildren(
    ...CHOICE_GROUPS.flatMap((group) => {
      const box = el('div', { className: 'choices' });
      for (const choice of ENGINE_CHOICES.filter((c) => c.group === group)) {
        const row = el('label', { className: 'choice' });
        row.dataset.choice = choice.id;
        if (choice.engine === 'agent') row.dataset.agent = choice.agentId;
        const radio = el('input', { type: 'radio', name: 'engineChoice', value: choice.id, checked: choice.id === current });
        radio.addEventListener('change', () => {
          $('engine').value = choice.engine;
          if (choice.agentId) $('agentId').value = choice.agentId;
          showEngineFields();
        });
        const logo = choice.icon
          ? el('img', { src: `icons/agents/${choice.icon}.png`, alt: '' })
          : el('span', { className: 'choice-glyph', textContent: choice.glyph });
        const text = el('span');
        text.append(
          el('span', { className: 'choice-name', textContent: choiceName(choice, t) }),
          el('span', { className: 'choice-hint', textContent: choiceHint(choice, t) }),
        );
        row.append(radio, logo, text, el('span', { className: 'choice-status' }));
        box.append(row);
      }
      return [el('div', { className: 'choice-group', textContent: t(`group.${group}`) }), box];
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
  for (const status of document.querySelectorAll('.choice-status')) status.textContent = '';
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
    const status = document.querySelector(`.choice[data-agent="${id}"] .choice-status`);
    if (!status) continue;
    status.className = `choice-status ${agent.available ? 'ready' : 'missing'}`;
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
$('checkAgent').addEventListener('click', checkAgents);

loadSettings().then((settings) => {
  const later = ['displayStyle', 'engine', 'agentId'];
  for (const field of TEXT_FIELDS) {
    if (!later.includes(field)) $(field).value = settings[field] ?? '';
  }
  localize();
  for (const field of later) $(field).value = settings[field];
  renderEngines();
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
