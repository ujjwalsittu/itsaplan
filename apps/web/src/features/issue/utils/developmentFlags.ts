import type { DevelopmentLink } from '@/lib/api/endpoints/git';

// The same flags the board read model computes on the server: only open pull requests,
// drafts included, count.
export function developmentFlags(links: DevelopmentLink[]): {
  checksFailing: boolean;
  changesRequested: boolean;
} {
  const open = links.filter((link) => link.kind === 'pull_request' && link.state === 'open');
  return {
    checksFailing: open.some(
      (link) => link.checkStatus === 'failed' || link.pipelineStatus === 'failed',
    ),
    changesRequested: open.some((link) => link.reviewState === 'changes_requested'),
  };
}
