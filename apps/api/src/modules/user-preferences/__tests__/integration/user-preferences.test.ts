import { describe, it, expect, beforeEach } from 'bun:test';
import { eq } from 'drizzle-orm';
import { db, userPreference } from '@repo/db';
import { api, authedApi, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { createAgent } from '#tests/helpers/agents';
import { createRole } from '#tests/helpers/roles';
import { resetDb } from '#tests/helpers/db';

// Account preferences are self-scoped: a user only ever reads and writes their own
// row, so there is no project or permission wiring to cover. A read before any write
// returns the defaults instead of failing, and a patch leaves omitted fields alone.

// Sign-up saves the browser's language with the release it ran. An account made before
// that, or by SCIM, has no row.
async function signUpWithoutPreferences() {
  const u = await signUpTestUser();
  await db.delete(userPreference).where(eq(userPreference.userId, u.userId));
  return u;
}

describe('user preferences', () => {
  beforeEach(resetDb);

  it('returns the defaults when nothing was saved', async () => {
    const u = await signUpTestUser();

    const res = await authedApi(u.cookie).account.preferences.get();

    expect(res.status).toBe(200);
    expect(res.data).toEqual({
      timezone: 'UTC',
      locale: 'en',
      theme: 'system',
      palette: 'default',
      customTheme: null,
      issueOpenMode: 'panel',
      startPage: 'work-items',
      showChatByDefault: false,
      agentRunsView: 'full',
      issueStatsOpen: true,
      issueStatsView: 'compact',
      issueActivityView: 'flat',
      autoWatch: true,
      onboardingSeen: false,
      showcaseSeen: false,
      lastProjectId: null,
      hotkeys: {},
      briefSummaryAgentId: null,
    });
  });

  it('uses the preferred supported browser language when nothing was saved', async () => {
    const u = await signUpWithoutPreferences();

    const res = await authedApi(u.cookie, {
      'accept-language': 'ru;q=0.4,zh-CN;q=0.9,en;q=0.8',
    }).account.preferences.get();

    expect(res.status).toBe(200);
    expect(res.data?.locale).toBe('zh-CN');
  });

  it('saves the preferred browser language with the first preference update', async () => {
    const u = await signUpWithoutPreferences();
    const client = authedApi(u.cookie, {
      'accept-language': 'uk-UA,uk;q=0.9,en;q=0.8',
    });

    await client.account.preferences.patch({ theme: 'dark' });

    const stored = await authedApi(u.cookie, { 'accept-language': 'en' }).account.preferences.get();
    expect(stored.data).toMatchObject({ locale: 'uk', theme: 'dark' });
  });

  it('saves a full update and reads it back', async () => {
    const u = await signUpTestUser();
    const client = authedApi(u.cookie);

    const res = await client.account.preferences.patch({
      timezone: 'Europe/Berlin',
      locale: 'uk',
      theme: 'dark',
      palette: 'nord',
      issueOpenMode: 'page',
      startPage: 'inbox',
      showChatByDefault: true,
      agentRunsView: 'compact',
      issueStatsOpen: false,
      issueStatsView: 'timeline',
      issueActivityView: 'grouped',
      autoWatch: false,
      onboardingSeen: true,
      showcaseSeen: true,
      hotkeys: { 'issue.new': 'i' },
    });

    expect(res.status).toBe(200);
    const stored = await client.account.preferences.get();
    expect(stored.data).toEqual({
      timezone: 'Europe/Berlin',
      locale: 'uk',
      theme: 'dark',
      palette: 'nord',
      customTheme: null,
      issueOpenMode: 'page',
      startPage: 'inbox',
      showChatByDefault: true,
      agentRunsView: 'compact',
      issueStatsOpen: false,
      issueStatsView: 'timeline',
      issueActivityView: 'grouped',
      autoWatch: false,
      onboardingSeen: true,
      showcaseSeen: true,
      lastProjectId: null,
      hotkeys: { 'issue.new': 'i' },
      briefSummaryAgentId: null,
    });
  });

  it('keeps the fields left out of a patch', async () => {
    const u = await signUpTestUser();
    const client = authedApi(u.cookie);
    await client.account.preferences.patch({ timezone: 'Europe/Berlin', theme: 'dark' });

    const res = await client.account.preferences.patch({ theme: 'light' });

    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ timezone: 'Europe/Berlin', theme: 'light' });
  });

  it('keeps the custom theme when another palette is picked', async () => {
    const u = await signUpTestUser();
    const client = authedApi(u.cookie);
    const customTheme = { accent: '#5e6ad2', background: '#101012', contrast: 30 };
    await client.account.preferences.patch({ palette: 'custom', customTheme });

    const res = await client.account.preferences.patch({ palette: 'github' });

    expect(res.data).toMatchObject({ palette: 'github', customTheme });
  });

  it('rejects a custom palette without its colors', async () => {
    const u = await signUpTestUser();

    const res = await authedApi(u.cookie).account.preferences.patch({ palette: 'custom' });

    expect(res.status).toBe(400);
  });

  it('rejects a custom theme color that is not a lowercase hex color', async () => {
    const u = await signUpTestUser();
    const client = authedApi(u.cookie);

    for (const accent of ['red; color: blue', '#5E6AD2', '#5e6ad', '5e6ad2']) {
      const res = await client.account.preferences.patch({
        palette: 'custom',
        customTheme: { accent, background: '#101012', contrast: 30 },
      });
      expect(res.status).toBe(400);
    }
  });

  it('takes a contrast from 0 to 100 in whole steps', async () => {
    const u = await signUpTestUser();
    const client = authedApi(u.cookie);
    const patch = (contrast: number) =>
      client.account.preferences.patch({
        palette: 'custom',
        customTheme: { accent: '#5e6ad2', background: '#101012', contrast },
      });

    for (const contrast of [0, 100]) expect((await patch(contrast)).status).toBe(200);
    for (const contrast of [-1, 101, 30.5]) expect((await patch(contrast)).status).toBe(400);
  });

  it('rejects an unknown palette', async () => {
    const u = await signUpTestUser();

    const res = await authedApi(u.cookie).account.preferences.patch({
      palette: 'sepia' as 'nord',
    });

    expect(res.status).toBe(400);
  });

  it('rejects an unknown timezone', async () => {
    const u = await signUpTestUser();

    const res = await authedApi(u.cookie).account.preferences.patch({ timezone: 'Mars/Olympus' });

    expect(res.status).toBe(400);
  });

  it('rejects a value outside the allowed set', async () => {
    const u = await signUpTestUser();

    const res = await authedApi(u.cookie).account.preferences.patch({
      theme: 'sepia' as 'dark',
    });

    expect(res.status).toBe(400);
  });

  it('rejects an unsupported locale', async () => {
    const u = await signUpTestUser();

    const res = await authedApi(u.cookie).account.preferences.patch({
      locale: 'de' as 'uk',
    });

    expect(res.status).toBe(400);
  });

  it('rejects an unknown agent runs view', async () => {
    const u = await signUpTestUser();

    const res = await authedApi(u.cookie).account.preferences.patch({
      agentRunsView: 'wide' as 'full',
    });

    expect(res.status).toBe(400);
  });

  it('rejects an unknown issue stats view', async () => {
    const u = await signUpTestUser();

    const res = await authedApi(u.cookie).account.preferences.patch({
      issueStatsView: 'lanes' as 'timeline',
    });

    expect(res.status).toBe(400);
  });

  it('rejects an unknown issue activity view', async () => {
    const u = await signUpTestUser();

    const res = await authedApi(u.cookie).account.preferences.patch({
      issueActivityView: 'stacked' as 'grouped',
    });

    expect(res.status).toBe(400);
  });

  it('keeps each user on their own preferences', async () => {
    const first = await signUpTestUser();
    const second = await signUpTestUser();
    await authedApi(first.cookie).account.preferences.patch({ theme: 'dark' });

    const res = await authedApi(second.cookie).account.preferences.get();

    expect(res.data).toMatchObject({ theme: 'system' });
  });

  it('remembers a project the user belongs to', async () => {
    const u = await signUpTestUser();
    const client = authedApi(u.cookie);
    const created = await createProject(client, { key: 'MKT', name: 'Marketing' });
    const projectId = created.data!.id;

    const res = await client.account.preferences.patch({ lastProjectId: projectId });

    expect(res.status).toBe(200);
    const stored = await client.account.preferences.get();
    expect(stored.data).toMatchObject({ lastProjectId: projectId });
  });

  it('rejects a project the user is not a member of', async () => {
    const owner = await signUpTestUser();
    const outsider = await signUpTestUser();
    const created = await createProject(authedApi(owner.cookie), { key: 'MKT', name: 'Marketing' });

    const res = await authedApi(outsider.cookie).account.preferences.patch({
      lastProjectId: created.data!.id,
    });

    expect(res.status).toBe(403);
  });

  it('lands on the brief', async () => {
    const client = authedApi((await signUpTestUser()).cookie);

    const res = await client.account.preferences.patch({ startPage: 'brief' });

    expect(res.status).toBe(200);
    expect((await client.account.preferences.get()).data?.startPage).toBe('brief');
  });

  describe('brief summary agent', () => {
    async function agentOf(client: ReturnType<typeof authedApi>, kind: 'internal' | 'external') {
      await createProject(client, { key: 'MKT', name: 'Marketing' });
      return (await createAgent(client, 'MKT', { name: 'Writer', username: 'writer', kind })).data!
        .agent.id;
    }

    it('sets an internal agent of a team the user is in, and clears it with null', async () => {
      const client = authedApi((await signUpTestUser()).cookie);
      const agentId = await agentOf(client, 'internal');

      const set = await client.account.preferences.patch({ briefSummaryAgentId: agentId });
      expect(set.status).toBe(200);
      expect((await client.account.preferences.get()).data?.briefSummaryAgentId).toBe(agentId);

      await client.account.preferences.patch({ briefSummaryAgentId: null });
      expect((await client.account.preferences.get()).data?.briefSummaryAgentId).toBeNull();
    });

    it('rejects an agent of a team the user is not in', async () => {
      const owner = authedApi((await signUpTestUser()).cookie);
      const agentId = await agentOf(owner, 'internal');
      const outsider = authedApi((await signUpTestUser()).cookie);

      const res = await outsider.account.preferences.patch({ briefSummaryAgentId: agentId });

      expect(res.status).toBe(400);
    });

    it('rejects an agent the user may not read in any of its projects', async () => {
      const ownerUser = await signUpTestUser();
      const owner = authedApi(ownerUser.cookie);
      const agentId = await agentOf(owner, 'internal');
      const role = await createRole(owner, 'MKT', {
        name: 'Work only',
        permissions: { work_items: { read: true } },
      });
      const member = await signUpTestUser();
      const invite = await owner
        .projects({ projectKey: 'MKT' })
        .invites.post({ email: member.email, role: 'member', roleId: role.data!.id });
      const asMember = authedApi(member.cookie);
      await asMember.invites({ token: invite.data!.token }).accept.post();

      const res = await asMember.account.preferences.patch({ briefSummaryAgentId: agentId });

      expect(res.status).toBe(400);
    });

    it('rejects an agent detached from every project', async () => {
      const client = authedApi((await signUpTestUser()).cookie);
      const agentId = await agentOf(client, 'internal');
      const teamId = (await client.projects.get()).data![0].teamId;
      await client.teams({ teamId })['ai-agents']({ agentId }).projects.put({ projectIds: [] });

      const res = await client.account.preferences.patch({ briefSummaryAgentId: agentId });

      expect(res.status).toBe(400);
    });

    it('rejects an external agent and an unknown id', async () => {
      const client = authedApi((await signUpTestUser()).cookie);
      const external = await agentOf(client, 'external');

      for (const id of [external, 999_999])
        expect((await client.account.preferences.patch({ briefSummaryAgentId: id })).status).toBe(
          400,
        );
    });
  });

  it('rejects a request without a session', async () => {
    const res = await api.account.preferences.get();

    expect(res.status).toBe(401);
  });
});
