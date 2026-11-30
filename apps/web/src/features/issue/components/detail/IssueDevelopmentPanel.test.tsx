import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import type { DevelopmentLink } from '@/lib/api/endpoints/git';
import common from '../../../../../messages/en/common.json';
import issue from '../../../../../messages/en/issue.json';
import IssueDevelopmentPanel from './IssueDevelopmentPanel';

const pullRequest: DevelopmentLink = {
  id: 1,
  provider: 'github',
  repository: 'acme/site',
  kind: 'pull_request',
  number: 42,
  title: 'New login page',
  url: 'https://github.com/acme/site/pull/42',
  state: 'open',
  draft: false,
  sourceBranch: 'eng-7-login',
  targetBranch: 'main',
  headSha: 'aaaaaaa1',
  author: 'octocat',
  pipelineStatus: null,
  pipelineUrl: null,
  checkStatus: null,
  checks: [],
  reviewState: null,
  updatedAt: '2026-11-30T10:00:00.000Z',
};

const commit: DevelopmentLink = {
  ...pullRequest,
  id: 2,
  kind: 'commit',
  number: null,
  title: 'Fix the header ENG-7',
  url: 'https://github.com/acme/site/commit/abc1234def',
  sourceBranch: 'main',
  headSha: 'abc1234def',
  author: 'hubot',
};

function markup(links: DevelopmentLink[], canManage = false) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={{ common, issue }} timeZone="UTC">
        <IssueDevelopmentPanel
          issueId={7}
          identifier="ENG-7"
          issueTitle="Login page"
          links={links}
          repositoryIssue={null}
          canEdit={false}
          canManage={canManage}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

it('shows the author and the base branch of a pull request', () => {
  const html = markup([pullRequest]);
  assert.match(html, /eng-7-login → main/);
  assert.match(html, /by octocat/);
});

it('shows a commit with its short sha, branch and author', () => {
  const html = markup([commit]);
  assert.match(html, />Commit</);
  assert.match(html, /abc1234 · main/);
  assert.doesNotMatch(html, /abc1234def ·/);
  assert.match(html, /by hubot/);
  assert.match(html, /Fix the header ENG-7/);
});

it('offers to copy the branch name', () => {
  assert.match(markup([pullRequest]), /aria-label="Copy branch name"/);
});

it('flags failing checks and requested changes on an open pull request', () => {
  const html = markup([
    { ...pullRequest, checkStatus: 'failed', reviewState: 'changes_requested' },
    { ...pullRequest, id: 3, number: 43, reviewState: 'approved' },
  ]);
  assert.match(html, />Checks failing</);
  assert.equal(html.match(/>Changes requested</g)?.length, 2);
  assert.match(html, />Approved</);
});

it('does not flag a closed pull request or a failed commit', () => {
  const html = markup([
    { ...pullRequest, state: 'closed', pipelineStatus: 'failed', reviewState: null },
    { ...commit, checkStatus: 'failed' },
  ]);
  assert.doesNotMatch(html, /Checks failing/);
  assert.doesNotMatch(html, /Changes requested/);
});
