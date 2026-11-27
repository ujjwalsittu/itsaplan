import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Notification } from '@/lib/api/endpoints/notifications';
import { notificationPath, notificationSubject } from './inboxNotification';

const update = {
  type: 'project_update',
  projectName: 'Marketing',
  issueSeq: null,
  documentId: null,
} as Notification;

describe('project update notification', () => {
  it('is about its project and leads to the updates page', () => {
    assert.equal(notificationSubject(update, 'Untitled'), 'Marketing');
    assert.equal(notificationPath(update, 'acme.MKT'), '/acme/MKT/updates');
  });
});
