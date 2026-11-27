import { beforeEach, describe, expect, it } from 'bun:test';
import { aiAgent, db, team as teamTable } from '@repo/db';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';

async function setup() {
  await signUpTestUser();
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  const columns = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns;
  const columnId = columns.find((c) => c.stateType === 'started')!.id;
  const issueId = (
    await api.projects({ projectKey: 'MKT' }).issues.post({ columnId, title: 'Task' })
  ).data!.id;
  return { api, issueId, ownerId: owner.userId };
}

const waiting = (api: Api, issueId: number) => api.issues({ issueId }).waiting;

describe('issue waiting', () => {
  beforeEach(resetDb);

  it('answers null while nothing is awaited', async () => {
    const { api, issueId } = await setup();
    const res = await waiting(api, issueId).get();
    expect(res.status).toBe(200);
    expect(res.data).toBeNull();
  });

  it('sets a person, replaces it with text and clears it', async () => {
    const { api, issueId, ownerId } = await setup();
    const set = await waiting(api, issueId).put({ waitingOnUserId: ownerId, note: 'Review' });
    expect(set.status).toBe(200);
    expect(set.data).toMatchObject({
      issueId,
      waitingOnUserId: ownerId,
      waitingOnText: '',
      note: 'Review',
    });
    expect(set.data!.waitingOnName).toBeTruthy();

    const replaced = await waiting(api, issueId).put({
      waitingOnUserId: null,
      waitingOnText: ' Vendor ',
    });
    expect(replaced.data).toMatchObject({
      id: set.data!.id,
      waitingOnUserId: null,
      waitingOnName: null,
      waitingOnText: 'Vendor',
      note: 'Review',
    });
    expect((await waiting(api, issueId).get()).data!.waitingOnText).toBe('Vendor');

    expect((await waiting(api, issueId).delete()).status).toBe(204);
    expect((await waiting(api, issueId).get()).data).toBeNull();
  });

  it('starts a new row after the old one was cleared', async () => {
    const { api, issueId } = await setup();
    const first = await waiting(api, issueId).put({ waitingOnText: 'A' });
    await waiting(api, issueId).delete();
    const second = await waiting(api, issueId).put({ waitingOnText: 'B' });
    expect(second.data!.id).not.toBe(first.data!.id);
  });

  it('shows the open row on the issue detail', async () => {
    const { api, issueId } = await setup();
    expect((await api.issues({ issueId }).get()).data!.waiting).toBeNull();
    await waiting(api, issueId).put({ waitingOnText: 'Legal' });
    expect((await api.issues({ issueId }).get()).data!.waiting).toMatchObject({
      waitingOnText: 'Legal',
    });
  });

  it('rejects a row with neither a person nor text', async () => {
    const { api, issueId } = await setup();
    expect((await waiting(api, issueId).put({})).status).toBe(400);
    expect((await waiting(api, issueId).put({ waitingOnText: '   ' })).status).toBe(400);
    await waiting(api, issueId).put({ waitingOnText: 'Legal' });
    expect((await waiting(api, issueId).put({ waitingOnText: '' })).status).toBe(400);
  });

  it('accepts text of 255 characters and rejects 256', async () => {
    const { api, issueId } = await setup();
    expect((await waiting(api, issueId).put({ waitingOnText: 'x'.repeat(255) })).status).toBe(200);
    expect((await waiting(api, issueId).put({ waitingOnText: 'x'.repeat(256) })).status).toBe(400);
  });

  it('rejects a user who is not a member of the project', async () => {
    const { api, issueId } = await setup();
    const stranger = await signUpTestUser();
    const res = await waiting(api, issueId).put({ waitingOnUserId: stranger.userId });
    expect(res.status).toBe(400);
  });

  async function inviteMember(api: Api) {
    const member = await signUpTestUser();
    const invite = await api.projects({ projectKey: 'MKT' }).invites.post({
      email: member.email,
      role: 'member',
    });
    await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();
    return member;
  }

  it('rejects a member that is an AI agent', async () => {
    const { api, issueId } = await setup();
    const bot = await inviteMember(api);
    const [team] = await db.select({ id: teamTable.id }).from(teamTable);
    await db
      .insert(aiAgent)
      .values({ teamId: team.id, userId: bot.userId, username: 'bot', kind: 'internal' });
    expect((await waiting(api, issueId).put({ waitingOnUserId: bot.userId })).status).toBe(400);
  });

  it('accepts another project member', async () => {
    const { api, issueId } = await setup();
    const member = await inviteMember(api);
    const res = await waiting(api, issueId).put({ waitingOnUserId: member.userId });
    expect(res.status).toBe(200);
  });

  it('refuses a non-member', async () => {
    const { issueId } = await setup();
    const outsider = authedApi((await signUpTestUser()).cookie);
    expect((await waiting(outsider, issueId).get()).status).toBe(403);
    expect((await waiting(outsider, issueId).put({ waitingOnText: 'x' })).status).toBe(403);
    expect((await waiting(outsider, issueId).delete()).status).toBe(403);
  });
});
