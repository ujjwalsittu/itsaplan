import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { setWorkspaceScim } from '@repo/auth';
import { authedApi } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { loadExtensions } from './helpers';

describe('workspace SCIM in the edition', () => {
  beforeEach(async () => {
    await resetDb();
    setWorkspaceScim(true);
  });
  afterEach(() => setWorkspaceScim(false));

  it('is turned on by the edition extensions', async () => {
    setWorkspaceScim(false);
    await loadExtensions();
    const { workspaceScim } = await import('@repo/auth');
    expect(workspaceScim()).toBe(true);
  });

  it('lets the workspace owner set it up and refuses an admin', async () => {
    const owner = await signUpTestUser({ name: 'Owner' });
    const ownerApi = authedApi(owner.cookie);
    const workspaceId = owner.workspaceId!;
    const scim = ownerApi.workspaces({ workspaceId }).scim;

    expect((await scim.get()).data).toMatchObject({ enabled: false, hasToken: false });
    expect((await scim.patch({ enabled: true })).status).toBe(400);
    expect((await scim.token.post()).status).toBe(200);
    expect((await scim.patch({ enabled: true })).data).toMatchObject({
      enabled: true,
      hasToken: true,
    });
    expect((await scim.groups.get()).status).toBe(200);

    const admin = await signUpTestUser({ name: 'Admin', team: false });
    const [team] = (await ownerApi.teams.get()).data!;
    const invite = await ownerApi
      .teams({ teamId: team!.id })
      .invites.post({ email: admin.email, role: 'member' });
    await authedApi(admin.cookie).invites({ token: invite.data!.token }).accept.post();
    const promoted = await ownerApi
      .workspaces({ workspaceId })
      .managers.post({ userId: admin.userId });
    expect(promoted.status).toBe(201);
    const asAdmin = authedApi(admin.cookie).workspaces({ workspaceId }).scim;
    expect((await asAdmin.get()).status).toBe(403);
    expect((await asAdmin.token.post()).status).toBe(403);
  });

  it('refuses a person outside the workspace', async () => {
    const owner = await signUpTestUser({ name: 'Owner' });
    const stranger = await signUpTestUser({ name: 'Stranger', team: false });
    const res = await authedApi(stranger.cookie)
      .workspaces({ workspaceId: owner.workspaceId! })
      .scim.get();
    expect(res.status).toBeGreaterThanOrEqual(403);
  });
});
