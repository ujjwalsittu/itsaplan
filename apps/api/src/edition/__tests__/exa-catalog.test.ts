import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { setExtraIntegrations } from '@repo/agent-tools';
import { authedApi, createProject } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { resetDb } from '#tests/helpers/db';
import { loadExtensions } from './helpers';

describe('Exa in the edition', () => {
  beforeEach(async () => {
    await resetDb();
    setExtraIntegrations();
  });
  afterEach(() => setExtraIntegrations());

  it('is added by the edition extensions and listed unlocked', async () => {
    await loadExtensions();
    const owner = await signUpTestUser({ name: 'Owner' });
    const asOwner = authedApi(owner.cookie);
    const project = await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
    const catalog = await asOwner
      .teams({ teamId: project.data!.teamId })
      .integrations.catalog.get();
    const exa = catalog.data?.find((i) => i.key === 'exa');
    expect(exa?.locked).toBeUndefined();
    expect(exa?.tools.map((t) => t.key)).toEqual(['exa_search', 'exa_contents', 'exa_answer']);
  });

  it('saves its API key through the credential path, redacted in the answer', async () => {
    await loadExtensions();
    const owner = await signUpTestUser({ name: 'Owner' });
    const asOwner = authedApi(owner.cookie);
    const project = await createProject(asOwner, { key: 'MKT', name: 'Marketing' });
    const integrations = asOwner.teams({ teamId: project.data!.teamId }).integrations;
    const saved = await integrations.post({
      integrationKey: 'exa',
      credential: { apiKey: 'exa-secret-key' },
    });
    expect(saved.status).toBe(201);
    expect(JSON.stringify(saved.data)).not.toContain('exa-secret-key');
  });
});
