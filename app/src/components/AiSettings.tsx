import { parts, t } from '../locales';
import { Select } from './Select';
import { createResource, createSignal, Show } from 'solid-js';
import { api, errorMessage } from '../api';
import { aiModel, MODEL_NAMES, setAiModel, startAi } from '../lib/ai';

/** Where keys are made, shown as the link's text. */
const KEYS_SITE = 'console.anthropic.com';

// Settings › AI: the Anthropic API key (kept in the system keychain) and the model.

export function AiSection() {
  const [status, { refetch }] = createResource(() => api.aiStatus().catch(() => null));
  const [key, setKey] = createSignal('');
  const [msg, setMsg] = createSignal<{ text: string; error?: boolean } | null>(null);
  const [testing, setTesting] = createSignal(false);

  async function save() {
    try {
      await api.aiSetKey(key().trim() || null);
      setKey('');
      await refetch();
      setMsg({ text: t('ai.keySavedMsg') });
    } catch (e) {
      setMsg({ text: errorMessage(e), error: true });
    }
  }
  async function remove() {
    try {
      await api.aiSetKey(null);
      await refetch();
      setMsg({ text: t('ai.keyRemovedMsg') });
    } catch (e) {
      setMsg({ text: errorMessage(e), error: true });
    }
  }
  async function test() {
    setTesting(true);
    setMsg(null);
    try {
      let text = '';
      const run = await startAi(
        { kind: 'compose' },
        { me: '', subject: '', to: [], original: null, draft: '', instruction: 'Just the word "Works!", nothing else.' },
        (answer) => (text = answer),
      );
      const o = await run.done;
      setMsg({ text: t('ai.tryResult', { answer: text.trim() || t('ai.noAnswer'), model: MODEL_NAMES[o.model]?.split(' —')[0] ?? o.model }) });
    } catch (e) {
      setMsg({ text: errorMessage(e), error: true });
    } finally {
      setTesting(false);
    }
  }

  const model = () => aiModel() ?? status()?.defaultModel ?? 'claude-opus-5-5';

  return (
    <div class="st-body">
      <p class="st-muted ai-intro">
        {parts('ai.intro', {
          site: (
            <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
              {KEYS_SITE}
            </a>
          ),
        })}
      </p>
      <div class="st-field">
        <span class="st-field-label">{t('ai.apiKey')}</span>
        <span class="st-field-value">
          <Show
            when={!status()?.configured}
            fallback={
              <>
                <span>{t('ai.keySaved')}</span>
                <button class="link-btn" onClick={() => void remove()}>
                  {t('ai.remove')}
                </button>
                <button class="btn secondary st-field-action" disabled={testing()} onClick={() => void test()}>
                  {testing() ? t('ai.trying') : t('ai.tryIt')}
                </button>
              </>
            }
          >
            <input
              class="st-input ai-key"
              type="password"
              placeholder={t('ai.keyPlaceholder')}
              autocomplete="off"
              spellcheck={false}
              aria-label={t('ai.keyLabel')}
              value={key()}
              onInput={(e) => setKey(e.currentTarget.value)}
              onKeyDown={(e) => e.key === 'Enter' && key().trim() && void save()}
            />
            <button class="btn primary" disabled={!key().trim()} onClick={() => void save()}>
              {t('ai.save')}
            </button>
          </Show>
        </span>
      </div>
      <div class="st-field">
        <span class="st-field-label">{t('ai.model')}</span>
        <span class="st-field-value">
          <Select
            class="ai-model"
            label={t('ai.model')}
            value={model()}
            options={(status()?.models ?? Object.keys(MODEL_NAMES)).map((m) => ({ value: m, label: MODEL_NAMES[m] ?? m }))}
            onChange={(m) => setAiModel(m)}
          />
        </span>
      </div>
      <p class="st-status" classList={{ error: !!msg()?.error }}>
        {msg()?.text ?? ''}
      </p>
      <p class="st-muted ai-privacy">
        {t('ai.privacy')}
      </p>
    </div>
  );
}
