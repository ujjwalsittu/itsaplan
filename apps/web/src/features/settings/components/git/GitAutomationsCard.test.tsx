import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { GitSettings } from '@/lib/api/endpoints/git';
import settingsMessages from '../../../../../messages/en/settings.json';
import common from '../../../../../messages/en/common.json';
import GitAutomationsCard from './GitAutomationsCard';

const settings: GitSettings = {
  enabled: true,
  webhookId: 'hook',
  payloadUrl: 'https://plan.example/webhooks/git/hook',
  secret: 'secret',
  onMergeColumnId: null,
  onOpenColumnId: null,
  onDraftColumnId: null,
  onReviewRequestedColumnId: null,
  closeKeywords: false,
  linkbackComments: true,
  repositories: [],
};

it('shows a column choice for every pull request step and the closing-words switch', () => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider
      locale="en"
      messages={{ common, settings: settingsMessages }}
      timeZone="UTC"
    >
      <GitAutomationsCard columns={[]} settings={settings} onChange={() => {}} />
    </NextIntlClientProvider>,
  );
  const order = ['When a draft', 'When opened', 'When review is requested', 'When merged'].map(
    (label) => html.indexOf(label),
  );
  assert.ok(order.every((index) => index >= 0));
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
  assert.match(html, /Closing words/);
  const switches = [...html.matchAll(/role="switch"[^>]*aria-checked="(true|false)"/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(switches, ['true', 'false']);
});
