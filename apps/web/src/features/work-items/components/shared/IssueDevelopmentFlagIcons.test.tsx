import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import workItems from '../../../../../messages/en/workItems.json';
import { IssueDevelopmentFlagIcons } from './IssueDevelopmentFlagIcons';

function markup(issue: { checksFailing?: boolean; changesRequested?: boolean }) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={{ workItems }} timeZone="UTC">
      <IssueDevelopmentFlagIcons issue={issue} />
    </NextIntlClientProvider>,
  );
}

it('shows an icon for each development flag', () => {
  const html = markup({ checksFailing: true, changesRequested: true });
  assert.match(html, /aria-label="Checks failing"/);
  assert.match(html, /aria-label="Changes requested"/);
});

it('shows nothing without a flag, as on a public board', () => {
  assert.equal(markup({}), '');
  assert.doesNotMatch(markup({ checksFailing: true }), /Changes requested/);
});
