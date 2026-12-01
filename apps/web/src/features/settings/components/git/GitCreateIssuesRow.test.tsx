import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import settingsMessages from '../../../../../messages/en/settings.json';
import GitCreateIssuesRow from './GitCreateIssuesRow';

function render(checked: boolean) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={{ settings: settingsMessages }} timeZone="UTC">
      <GitCreateIssuesRow checked={checked} onChange={() => {}} />
    </NextIntlClientProvider>,
  );
}

it('shows the switch that opens repository issues for new issues', () => {
  const on = render(true);
  assert.match(on, /Open GitHub issues/);
  assert.match(on, /only two-way repository/);
  assert.match(on, /role="switch"[^>]*aria-checked="true"/);
  assert.match(render(false), /role="switch"[^>]*aria-checked="false"/);
});
