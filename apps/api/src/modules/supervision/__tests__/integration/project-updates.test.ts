import { beforeEach, describe, expect, it } from 'bun:test';
import { db, project as projectTable, webhookDelivery } from '@repo/db';
import { eq } from 'drizzle-orm';
import { authedApi, type Api, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';

async function setup() {
  await signUpTestUser();
  const owner = await signUpTestUser();
  const api = authedApi(owner.cookie);
  await createProject(api, { key: 'MKT', name: 'Marketing' });
  const columns = (await api.projects({ projectKey: 'MKT' }).get()).data!.columns;
  const column = (stateType: string) => columns.find((c) => c.stateType === stateType)!.id;
  return { api, owner, column };
}

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

// Treaty revives a date string into a Date.
const ymd = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

const project = (api: Api) => api.projects({ projectKey: 'MKT' });
const post = (api: Api, body: Record<string, unknown>) => project(api).updates.post(body as never);

describe('project updates', () => {
  beforeEach(resetDb);

  it('posts an update and lists it newest first with the author', async () => {
    const { api, owner } = await setup();
    const first = await post(api, { health: 'on_track', body: 'All good' });
    expect(first.status).toBe(201);
    expect(first.data).toMatchObject({
      health: 'on_track',
      body: 'All good',
      author: { id: owner.userId },
    });
    await post(api, { health: 'at_risk', body: 'Slipping' });

    const list = await project(api).updates.get();
    expect(list.data!.map((u) => u.body)).toEqual(['Slipping', 'All good']);
  });

  it('accepts an empty body and a body of 20000 characters, refuses 20001', async () => {
    const { api } = await setup();
    expect((await post(api, { health: 'on_track' })).status).toBe(201);
    expect((await post(api, { health: 'on_track', body: 'a'.repeat(20000) })).status).toBe(201);
    expect((await post(api, { health: 'on_track', body: 'a'.repeat(20001) })).status).toBe(400);
  });

  it('refuses an unknown health', async () => {
    const { api } = await setup();
    expect((await post(api, { health: 'fine' })).status).toBe(400);
  });

  it('refuses a user who is not a member', async () => {
    const { api } = await setup();
    const stranger = authedApi((await signUpTestUser()).cookie);
    expect((await post(stranger, { health: 'on_track' })).status).toBe(403);
    expect((await project(stranger).updates.get()).status).toBe(403);
    expect((await project(stranger).health.get()).status).toBe(403);
    expect((await project(api).updates.get()).status).toBe(200);
  });

  it('delivers project_update.created with ids and health only', async () => {
    const { api } = await setup();
    await project(api).webhooks.post({
      url: 'https://example.com/hook',
      events: ['project_update.created'],
    } as never);
    const update = (await post(api, { health: 'off_track', body: 'secret text' })).data!;
    const rows = await db.select().from(webhookDelivery);
    expect(rows.map((r) => r.eventType)).toEqual(['project_update.created']);
    expect((rows[0].payload as { data: unknown }).data).toEqual({
      projectUpdate: { id: update.id, projectId: update.projectId, health: 'off_track' },
    });
    expect(JSON.stringify(rows[0].payload)).not.toContain('secret text');
  });
});

describe('project health', () => {
  beforeEach(resetDb);

  it('is on_track with no prediction and no update', async () => {
    const { api, column } = await setup();
    await project(api).issues.post({ columnId: column('unstarted'), title: 'Open' });
    expect((await project(api).health.get()).data).toMatchObject({
      projectKey: 'MKT',
      projectName: 'Marketing',
      health: 'on_track',
      latestUpdate: null,
      predictedFinish: null,
      target: null,
    });
  });

  it('measures progress against the time to the milestone target', async () => {
    const { api, column } = await setup();
    // Ten days into a twenty-day run to the target.
    await db
      .update(projectTable)
      .set({ createdAt: new Date(Date.now() - 10 * 86_400_000) })
      .where(eq(projectTable.key, 'MKT'));
    await project(api).issues.post({ columnId: column('completed'), title: 'Done' });
    const milestone = (await project(api).milestones.post({ title: 'Beta', targetDate: day(10) }))
      .data!;
    for (const title of ['A', 'B'])
      await project(api).issues.post({
        columnId: column('unstarted'),
        title,
        milestoneId: milestone.id,
      });

    const row = (await project(api).health.get()).data!;
    // One of three done at 50% of the time: a gap of about -0.17.
    expect(row.health).toBe('at_risk');
    expect(ymd(row.target as never)).toBe(day(10));
  });

  it('is off_track when the target has passed with work left', async () => {
    const { api, column } = await setup();
    const milestone = (await project(api).milestones.post({ title: 'Late', targetDate: day(-2) }))
      .data!;
    await project(api).issues.post({
      columnId: column('unstarted'),
      title: 'Open',
      milestoneId: milestone.id,
    });
    expect((await project(api).health.get()).data!.health).toBe('off_track');
  });

  it('predicts the same finish as the burnup chart and the brief', async () => {
    const { api, column } = await setup();
    await project(api).issues.post({ columnId: column('completed'), title: 'Done' });
    for (const title of ['A', 'B'])
      await project(api).issues.post({ columnId: column('unstarted'), title });

    const projected = (await project(api).analytics.burnup.get({ query: {} })).data!.forecast
      .projectedDate;
    expect(projected).not.toBeNull();
    const row = (await project(api).health.get()).data!;
    expect(ymd(row.predictedFinish as never)).toBe(ymd(projected as never));
    const inBrief = (await api.brief.get()).data!.projects.find((p) => p.projectKey === 'MKT')!;
    expect(ymd(inBrief.predictedFinish as never)).toBe(ymd(projected as never));
  });

  it('ignores a milestone with no open issue', async () => {
    const { api, column } = await setup();
    await project(api).issues.post({ columnId: column('completed'), title: 'Done' });
    const milestone = (await project(api).milestones.post({ title: 'Old', targetDate: day(-5) }))
      .data!;
    await project(api).issues.post({
      columnId: column('completed'),
      title: 'Also done',
      milestoneId: milestone.id,
    });
    await project(api).issues.post({ columnId: column('unstarted'), title: 'Open' });
    const row = (await project(api).health.get()).data!;
    expect(row).toMatchObject({ target: null, health: 'on_track' });
  });

  it('has no predicted finish when nothing is open', async () => {
    const { api, column } = await setup();
    await project(api).issues.post({ columnId: column('completed'), title: 'Done' });
    expect((await project(api).health.get()).data!.predictedFinish).toBeNull();
  });

  it('shows the latest update and an excerpt of its body', async () => {
    const { api, column } = await setup();
    await project(api).issues.post({ columnId: column('completed'), title: 'Done' });
    const milestone = (await project(api).milestones.post({ title: 'B', targetDate: day(1) }))
      .data!;
    await project(api).issues.post({
      columnId: column('unstarted'),
      title: 'Open',
      milestoneId: milestone.id,
    });
    await post(api, { health: 'on_track', body: '## Status\n\n**Fine** overall' });

    const row = (await project(api).health.get()).data!;
    expect(row.health).toBe('on_track');
    expect(row.latestUpdate).toMatchObject({ health: 'on_track', excerpt: 'Status Fine overall' });
  });
});
