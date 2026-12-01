import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import settingsMessages from '../../../../../messages/en/settings.json';
import type { GitUserMappingLogin } from '@/lib/api/endpoints/git';
import TeamGitUserMappingList from './TeamGitUserMappingList';

const members = [
  { userId: 'u1', name: 'Ada', username: 'ada' },
  { userId: 'u2', name: 'Grace', username: null },
];

function render(logins: GitUserMappingLogin[]) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={{ settings: settingsMessages }} timeZone="UTC">
      <TeamGitUserMappingList logins={logins} members={members} onMap={() => undefined} />
    </NextIntlClientProvider>,
  );
}

it('lists each login with its member and offers a suggestion only while unmapped', () => {
  const html = render([
    { providerLogin: 'ada-gh', userId: 'u1', suggestedUserId: null },
    { providerLogin: 'grace-gh', userId: null, suggestedUserId: 'u2' },
  ]);
  assert.match(html, /ada-gh/);
  assert.match(html, /aria-label="Member for grace-gh"/);
  assert.match(html, /<button[^>]*>Use Grace<\/button>/);
  assert.doesNotMatch(html, /Use Ada/);
});

it('says when there is no login to map', () => {
  assert.match(render([]), /No logins to map yet/);
});
