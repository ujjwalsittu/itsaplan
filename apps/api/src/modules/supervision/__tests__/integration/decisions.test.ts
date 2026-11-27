import { beforeEach, describe, expect, it } from 'bun:test';
import {
  agentRun,
  aiAgent,
  db,
  decisionRequest,
  notification,
  team as teamTable,
  webhookDelivery,
} from '@repo/db';
import { eq } from 'drizzle-orm';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { createAgent } from '#tests/helpers/agents';
import { resetDb } from '#tests/helpers/db';
import { answerDecision } from '../../decisions';

interface Member {
  api: Api;
  userId: string;
  cookie: string;
  username: string;
}

async function setup() {
  const god = authedApi((await signUpTestUser()).cookie);
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  const columns = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns;
  const issue = (
    await api
      .projects({ projectKey: 'MKT' })
      .issues.post({ columnId: columns[0].id, title: 'Pick a name' })
  ).data!;
  const asker: Member = {
    api,
    userId: owner.userId,
    cookie: owner.cookie,
    username: owner.username,
  };
  return { god, asker, issue, columns };
}

async function addMember(asker: Member): Promise<Member> {
  const u = await signUpTestUser();
  const invite = await asker.api
    .projects({ projectKey: 'MKT' })
    .invites.post({ email: u.email, role: 'member' });
  const api = authedApi(u.cookie);
  await api.invites({ token: invite.data!.token }).accept.post();
  return { api, userId: u.userId, cookie: u.cookie, username: u.username };
}

const ask = (m: Member, issueId: number, body: Record<string, unknown>) =>
  m.api.issues({ issueId }).decisions.post(body as never);

async function timeline(m: Member, issueId: number) {
  const res = await m.api.issues({ issueId }).feed.get({ query: {} });
  return JSON.stringify(res.data);
}

describe('decision requests', () => {
  beforeEach(resetDb);

  it('asks a member and lists the decision on the issue', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const res = await ask(asker, issue.id, {
      askedUserId: member.userId,
      question: ' Which name? ',
      options: [' Alpha ', 'Beta'],
    });
    expect(res.status).toBe(201);
    expect(res.data).toMatchObject({
      projectId: issue.projectId,
      issue: { id: issue.id, identifier: issue.identifier },
      askedUserId: member.userId,
      askedByUserId: asker.userId,
      question: 'Which name?',
      options: ['Alpha', 'Beta'],
      status: 'open',
      answer: '',
      answeredByUserId: null,
      answeredAt: null,
    });

    const list = await asker.api.issues({ issueId: issue.id }).decisions.get({ query: {} });
    expect(list.data!.map((d) => d.id)).toEqual([res.data!.id]);
    const answered = await asker.api
      .issues({ issueId: issue.id })
      .decisions.get({ query: { status: 'answered' } });
    expect(answered.data).toEqual([]);
  });

  it('notifies the asked member and nobody else', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const res = await ask(asker, issue.id, { askedUserId: member.userId, question: 'Ship it?' });

    const rows = await db.select().from(notification).where(eq(notification.type, 'decision'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: member.userId,
      decisionId: res.data!.id,
      issueId: issue.id,
      actorUserId: asker.userId,
      readAt: null,
    });
  });

  it('refuses to ask yourself, an agent or a non-member', async () => {
    const { asker, issue } = await setup();
    const self = await ask(asker, issue.id, { askedUserId: asker.userId, question: 'Q' });
    expect(self.status).toBe(400);
    expect(JSON.stringify(self.error?.value)).toContain('Ask someone else');

    const bot = await addMember(asker);
    const [team] = await db.select({ id: teamTable.id }).from(teamTable);
    await db
      .insert(aiAgent)
      .values({ teamId: team.id, userId: bot.userId, username: 'bot', kind: 'internal' });
    expect((await ask(asker, issue.id, { askedUserId: bot.userId, question: 'Q' })).status).toBe(
      400,
    );

    const stranger = await signUpTestUser();
    expect(
      (await ask(asker, issue.id, { askedUserId: stranger.userId, question: 'Q' })).status,
    ).toBe(400);
  });

  it('validates the question and the options', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const send = (body: Record<string, unknown>) =>
      ask(asker, issue.id, { askedUserId: member.userId, ...body }).then((r) => r.status);
    expect(await send({ question: '' })).toBe(400);
    expect(await send({ question: 'q'.repeat(2000) })).toBe(201);
    expect(await send({ question: 'q'.repeat(2001) })).toBe(400);
    expect(await send({ question: 'Q', options: Array(10).fill('a') })).toBe(201);
    expect(await send({ question: 'Q', options: Array(11).fill('a') })).toBe(400);
    expect(await send({ question: 'Q', options: [''] })).toBe(400);
    expect(await send({ question: 'Q', options: ['   '] })).toBe(400);
    expect(await send({ question: 'Q', options: ['a'.repeat(255)] })).toBe(201);
    expect(await send({ question: 'Q', options: ['a'.repeat(256)] })).toBe(400);
  });

  it('answers: marks the decision, reads its notifications and comments on the issue', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const d = (
      await ask(asker, issue.id, {
        askedUserId: member.userId,
        question: 'Line one\nLine two',
        options: ['Alpha', 'Beta'],
      })
    ).data!;

    const res = await member.api.decisions({ decisionId: d.id }).answer.post({ answer: 'Beta' });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      status: 'answered',
      answer: 'Beta',
      answeredByUserId: member.userId,
    });
    expect(res.data!.answeredAt).toBeTruthy();

    const [row] = await db.select().from(notification).where(eq(notification.decisionId, d.id));
    expect(row.readAt).not.toBeNull();
    expect(await timeline(asker, issue.id)).toContain(
      JSON.stringify('**Decision:** Beta\n\n> Line one\n> Line two').slice(1, -1),
    );
    const asked = (await asker.api.notifications.get({ query: {} })).data!.items;
    expect(asked.some((n) => n.type === 'commented')).toBe(true);
  });

  it('takes free text when there are no options and refuses a value outside the options', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const free = (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Why?' }))
      .data!;
    const bad = (
      await ask(asker, issue.id, { askedUserId: member.userId, question: 'Pick', options: ['A'] })
    ).data!;
    const answer = (id: number, text: string) =>
      member.api.decisions({ decisionId: id }).answer.post({ answer: text });

    expect((await answer(bad.id, 'C')).status).toBe(400);
    expect((await answer(free.id, '')).status).toBe(400);
    expect((await answer(free.id, 'a'.repeat(5001))).status).toBe(400);
    expect((await answer(free.id, 'Because')).status).toBe(200);
    expect((await answer(bad.id, 'A')).status).toBe(200);
  });

  it('refuses an answer from someone who was not asked', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const other = await addMember(asker);
    const d = (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Q' })).data!;

    for (const who of [asker, other]) {
      const res = await who.api.decisions({ decisionId: d.id }).answer.post({ answer: 'x' });
      expect(res.status).toBe(403);
    }
    const open = await member.api.decisions.get({ query: {} });
    expect(open.data!.map((x) => x.id)).toEqual([d.id]);
  });

  it('refuses an answer once the asked member left the project', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const d = (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Q' })).data!;
    await asker.api.projects({ projectKey: 'MKT' }).members({ userId: member.userId }).delete();

    const res = await member.api.decisions({ decisionId: d.id }).answer.post({ answer: 'x' });
    expect(res.status).toBe(403);
  });

  it('refuses a non-asked caller on the MCP path', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const d = (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Q' })).data!;
    const other = await addMember(asker);
    const mcp = authedApi(other.cookie, { 'x-mcp-loopback': '1' });

    const res = await mcp.decisions({ decisionId: d.id }).answer.post({ answer: 'x' });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.error?.value)).toContain('Only the asked person can answer');
    const mine = await authedApi(member.cookie, { 'x-mcp-loopback': '1' }).decisions.get({
      query: {},
    });
    expect(mine.status).toBe(200);
    expect(mine.data!.map((x) => x.id)).toEqual([d.id]);
  });

  it('posts the answer comment without telling the people or agents it names', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const other = await addMember(asker);
    const agent = (
      await createAgent(asker.api, 'MKT', { name: 'Bot', username: 'helper', kind: 'internal' })
    ).data!.agent;
    const d = (
      await ask(asker, issue.id, {
        askedUserId: member.userId,
        question: `Ask @${other.username} or @${agent.username}?`,
      })
    ).data!;

    const res = await member.api
      .decisions({ decisionId: d.id })
      .answer.post({ answer: `@${other.username} please` });
    expect(res.status).toBe(200);

    expect(await timeline(asker, issue.id)).toContain(`@${agent.username}`);
    const mentioned = await other.api.notifications.get({ query: { types: 'mentioned' } });
    expect(mentioned.data!.items).toEqual([]);
    expect(await db.select().from(agentRun).where(eq(agentRun.issueId, issue.id))).toEqual([]);
  });

  it('keeps at most 20 open decisions from one asker to one person', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    for (let i = 0; i < 20; i++)
      expect(
        (await ask(asker, issue.id, { askedUserId: member.userId, question: `Q${i}` })).status,
      ).toBe(201);

    const over = await ask(asker, issue.id, { askedUserId: member.userId, question: 'One more' });
    expect(over.status).toBe(400);
    expect(JSON.stringify(over.error?.value)).toContain('Too many open decisions for this person');

    const open = (await member.api.decisions.get({ query: {} })).data!;
    await member.api.decisions({ decisionId: open[0].id }).answer.post({ answer: 'x' });
    expect(
      (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Now' })).status,
    ).toBe(201);
  });

  it('lists at most 100 decisions on an issue and asked of the caller', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    await db.insert(decisionRequest).values(
      Array.from({ length: 101 }, (_, i) => ({
        projectId: issue.projectId,
        issueId: issue.id,
        askedUserId: member.userId,
        askedByUserId: asker.userId,
        question: `Q${i}`,
      })),
    );

    const onIssue = (await asker.api.issues({ issueId: issue.id }).decisions.get({ query: {} }))
      .data!;
    expect(onIssue).toHaveLength(100);
    expect(onIssue[0].question).toBe('Q100');
    expect((await member.api.decisions.get({ query: {} })).data!).toHaveLength(100);
  });

  it('refuses an answer from a deactivated account', async () => {
    const { god, asker, issue } = await setup();
    const member = await addMember(asker);
    const d = (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Q' })).data!;
    expect((await god.god.users({ userId: member.userId }).deactivate.post()).status).toBe(200);

    await expect(answerDecision(d.id, member.userId, 'x')).rejects.toMatchObject({
      status: 403,
      message: 'This account is deactivated',
    });
    const list = await asker.api.issues({ issueId: issue.id }).decisions.get({ query: {} });
    expect(list.data![0]).toMatchObject({ status: 'open' });
  });

  it('refuses to ask or wait on a deactivated account', async () => {
    const { god, asker, issue } = await setup();
    const member = await addMember(asker);
    await god.god.users({ userId: member.userId }).deactivate.post();

    expect((await ask(asker, issue.id, { askedUserId: member.userId, question: 'Q' })).status).toBe(
      400,
    );
    const wait = await asker.api
      .issues({ issueId: issue.id })
      .waiting.put({ waitingOnUserId: member.userId });
    expect(wait.status).toBe(400);
  });

  it('answers once: a second answer is 409', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const d = (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Q' })).data!;
    const answer = () => member.api.decisions({ decisionId: d.id }).answer.post({ answer: 'x' });

    expect((await answer()).status).toBe(200);
    const again = await answer();
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.error?.value)).toContain('Decision already answered');
  });

  it('lets one of two simultaneous answers win', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const d = (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Q' })).data!;
    const answer = (text: string) =>
      member.api.decisions({ decisionId: d.id }).answer.post({ answer: text });

    const results = await Promise.all([answer('one'), answer('two')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const comments = (await timeline(asker, issue.id)).match(/Decision:/g) ?? [];
    expect(comments).toHaveLength(1);
  });

  it('withdraws by the asker or the asked member, once', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const other = await addMember(asker);
    const ask1 = async () =>
      (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Q' })).data!;
    const withdraw = (m: Member, id: number) => m.api.decisions({ decisionId: id }).withdraw.post();

    const first = await ask1();
    expect((await withdraw(other, first.id)).status).toBe(403);
    const res = await withdraw(asker, first.id);
    expect(res.status).toBe(200);
    expect(res.data!.status).toBe('withdrawn');
    expect((await withdraw(asker, first.id)).status).toBe(409);
    const [row] = await db.select().from(notification).where(eq(notification.decisionId, first.id));
    expect(row.readAt).not.toBeNull();
    expect(
      (await member.api.decisions({ decisionId: first.id }).answer.post({ answer: 'x' })).status,
    ).toBe(409);

    const second = await ask1();
    expect((await withdraw(member, second.id)).status).toBe(200);
  });

  it('lists the decisions asked of the caller, newest first, by status', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    const one = (await ask(asker, issue.id, { askedUserId: member.userId, question: 'One' })).data!;
    const two = (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Two' })).data!;
    await member.api.decisions({ decisionId: one.id }).answer.post({ answer: 'x' });

    expect((await member.api.decisions.get({ query: {} })).data!.map((d) => d.id)).toEqual([
      two.id,
    ]);
    const done = await member.api.decisions.get({ query: { status: 'answered' } });
    expect(done.data!.map((d) => d.id)).toEqual([one.id]);
    expect((await asker.api.decisions.get({ query: {} })).data).toEqual([]);
  });

  it('hides decisions of projects the caller cannot read from the list', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    await ask(asker, issue.id, { askedUserId: member.userId, question: 'Q' });
    await asker.api.projects({ projectKey: 'MKT' }).members({ userId: member.userId }).delete();
    expect((await member.api.decisions.get({ query: {} })).data).toEqual([]);
  });

  it('sends webhook events without the question or the answer', async () => {
    const { asker, issue } = await setup();
    const member = await addMember(asker);
    await asker.api.projects({ projectKey: 'MKT' }).webhooks.post({
      url: 'https://example.com/hook',
      events: ['decision.created', 'decision.answered', 'decision.withdrawn'],
    });
    const d = (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Secret?' }))
      .data!;
    await member.api.decisions({ decisionId: d.id }).answer.post({ answer: 'Hush' });
    const d2 = (await ask(asker, issue.id, { askedUserId: member.userId, question: 'Q2' })).data!;
    await asker.api.decisions({ decisionId: d2.id }).withdraw.post();

    const rows = await db.select().from(webhookDelivery).orderBy(webhookDelivery.id);
    expect(rows.map((r) => r.eventType)).toEqual([
      'decision.created',
      'decision.answered',
      'decision.created',
      'decision.withdrawn',
    ]);
    expect((rows[1].payload as { data: unknown }).data).toEqual({
      decision: {
        id: d.id,
        issueId: issue.id,
        projectId: issue.projectId,
        askedUserId: member.userId,
        status: 'answered',
      },
    });
    expect(JSON.stringify(rows.map((r) => r.payload))).not.toMatch(/Secret|Hush/);
  });
});
