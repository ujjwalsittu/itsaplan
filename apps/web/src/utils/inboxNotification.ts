import type { useTranslations } from 'next-intl';
import type { Notification } from '@/lib/api/endpoints/notifications';
import { commentPath, documentPath, issuePath, updatesPath } from '@/utils/paths';

type EventMessages = ReturnType<typeof useTranslations<'inbox.event'>>;

// What a notification is about: its project, document, or issue.
export function notificationSubject(n: Notification, untitled: string): string {
  if (n.type === 'project_update') return n.projectName;
  return n.documentId != null
    ? [n.documentIcon, n.documentTitle?.trim() || untitled].filter(Boolean).join(' ')
    : `${n.projectKey}-${n.issueSeq} ${n.issueTitle}`;
}

// The verb phrase for a notification, addressed to the reader ("you").
export function notificationEventText(n: Notification, te: EventMessages): string {
  const who = n.actorName ?? te('someone');
  if (n.type === 'reacted') return te('reacted', { who, emoji: n.reactionEmoji ?? '' });
  if (n.type !== 'state_changed') return te(n.type, { who });
  return n.fromState && n.toState
    ? te('stateChanged', { who, from: n.fromState, to: n.toState })
    : te('stateChangedPlain', { who });
}

// Where a notification leads. `ref` is the project's "<teamRef>.<key>", which the row lacks.
export function notificationPath(n: Notification, ref: string): string | null {
  if (n.type === 'project_update') return updatesPath(ref);
  if (n.documentId != null) return documentPath(ref, n.documentId);
  if (n.issueSeq == null) return null;
  return n.issueCommentId != null
    ? commentPath(ref, n.issueSeq, n.issueCommentId)
    : issuePath(ref, n.issueSeq);
}
