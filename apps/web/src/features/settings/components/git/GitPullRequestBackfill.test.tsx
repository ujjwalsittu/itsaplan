import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import settingsMessages from '../../../../../messages/en/settings.json';
import GitPullRequestBackfill from './GitPullRequestBackfill';

it('offers to link the existing pull requests of a repository', () => {
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={{ settings: settingsMessages }} timeZone="UTC">
        <GitPullRequestBackfill projectKey="MKT" repositoryId={1} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  assert.match(html, /Link existing pull requests/);
  assert.match(html, /up to 300/);
  assert.match(html, /<button[^>]*>Link<\/button>/);
});
