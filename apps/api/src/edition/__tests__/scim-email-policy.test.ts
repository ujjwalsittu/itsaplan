import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { rotateScimToken, setAuthSettings, setScimSettings, setWorkspaceScim } from '@repo/auth';
import { setExtraIntegrations } from '@repo/agent-tools';
import { authedApi, scimApi } from '#tests/helpers/app';
import { signUpTestUser, type TestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { setScimEmailPolicy } from '#modules/scim/email-policy';
import { scimUserBody } from '#modules/scim/__tests__/helpers';
import { loadExtensions } from './helpers';

// Hands back the token: a Treaty client is thenable, so an async function cannot return one.
async function scimToken(workspaceId: number | null) {
  const token = await rotateScimToken(workspaceId);
  await setScimSettings(workspaceId, { enabled: true });
  return token;
}

const usersOf = (token: string) => scimApi(token).scim.v2.Users;

async function addToWorkspace(owner: TestUser, member: TestUser) {
  const ownerApi = authedApi(owner.cookie);
  const [team] = (await ownerApi.teams.get()).data!;
  const invite = await ownerApi
    .teams({ teamId: team!.id })
    .invites.post({ email: member.email, role: 'member' });
  await authedApi(member.cookie).invites({ token: invite.data!.token }).accept.post();
}

describe('SCIM address policy in the edition', () => {
  let owner: TestUser;

  beforeEach(async () => {
    await resetDb();
    await loadExtensions();
    owner = await signUpTestUser({ name: 'Owner' });
  });
  afterEach(() => {
    setWorkspaceScim(false);
    setExtraIntegrations();
    setScimEmailPolicy();
  });

  it('refuses a new account from a workspace provider on a closed instance', async () => {
    await setAuthSettings({ registration: 'closed' });
    const users = usersOf(await scimToken(owner.workspaceId!));

    const res = await users.post(scimUserBody({ userName: 'new@example.com' }));

    expect(res.status).toBe(400);
  });

  it('refuses a new account at a domain the instance does not admit', async () => {
    await setAuthSettings({ allowedEmailDomains: ['acme.test'] });
    const users = usersOf(await scimToken(owner.workspaceId!));

    const refused = await users.post(scimUserBody({ userName: 'new@example.com' }));
    const accepted = await users.post(scimUserBody({ userName: 'new@acme.test' }));

    expect(refused.status).toBe(400);
    expect(accepted.status).toBe(201);
  });

  it('refuses a new account on an invite-only instance unless this workspace invited it', async () => {
    await setAuthSettings({ registration: 'invite' });
    const users = usersOf(await scimToken(owner.workspaceId!));
    const ownerApi = authedApi(owner.cookie);
    const [team] = (await ownerApi.teams.get()).data!;
    await ownerApi
      .teams({ teamId: team!.id })
      .invites.post({ email: 'invited@example.com', role: 'member' });

    const refused = await users.post(scimUserBody({ userName: 'new@example.com' }));
    const accepted = await users.post(scimUserBody({ userName: 'invited@example.com' }));

    expect(refused.status).toBe(400);
    expect(accepted.status).toBe(201);
  });

  it('refuses to link an account outside the workspace', async () => {
    const outsider = await signUpTestUser({ name: 'Outsider' });
    const users = usersOf(await scimToken(owner.workspaceId!));

    const res = await users.post(scimUserBody({ userName: outsider.email }));

    expect(res.status).toBe(400);
  });

  it('links an account already in the workspace, even on a closed instance', async () => {
    const member = await signUpTestUser({ name: 'Member', team: false });
    await addToWorkspace(owner, member);
    await setAuthSettings({ registration: 'closed' });
    const users = usersOf(await scimToken(owner.workspaceId!));

    const res = await users.post(scimUserBody({ userName: member.email.toUpperCase() }));

    expect(res.status).toBe(201);
    expect(res.data!.id).toBe(member.userId);
  });

  it('leaves the instance provider free to create and link any address', async () => {
    const outsider = await signUpTestUser({ name: 'Outsider' });
    await setAuthSettings({ registration: 'closed', allowedEmailDomains: ['acme.test'] });
    const users = usersOf(await scimToken(null));

    expect((await users.post(scimUserBody({ userName: 'new@example.com' }))).status).toBe(201);
    expect((await users.post(scimUserBody({ userName: outsider.email }))).status).toBe(201);
  });
});
