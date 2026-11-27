import { beforeEach, describe, expect, it } from 'bun:test';
import { auth } from '@repo/auth';
import { app, authedApi, createProject, type Api } from '#tests/helpers/app';
import { signUpTestUser } from '#tests/helpers/auth';
import { createAgent } from '#tests/helpers/agents';
import { resetDb } from '#tests/helpers/db';
import { mcpAccessToken, mcpRpc } from '#tests/helpers/mcp';
import { routeTools } from '../../generate';

// The instance admin tools: god-mode routes offered over MCP only to the instance owner, and
// only while the instance setting mcpAdminTools is on.

const ADMIN_TOOLS = [
  'list_instance_users',
  'get_instance_user',
  'verify_instance_user_email',
  'deactivate_instance_user',
  'reactivate_instance_user',
  'delete_instance_user',
  'list_instance_projects',
  'get_instance_project',
  'list_instance_teams',
  'get_instance_team',
  'list_instance_team_projects',
  'list_instance_team_members',
  'list_system_roles',
  'create_system_role',
  'update_system_role',
  'delete_system_role',
  'get_instance_auth_settings',
  'get_instance_storage_settings',
  'get_instance_project_defaults',
  'get_instance_agent_settings',
  'get_instance_job_settings',
  'get_instance_sharing_settings',
  'get_instance_api_key_settings',
];

interface ToolResult {
  isError: boolean;
  status: number;
  text: string;
  data: { id: string; active: boolean; items: { id: string; email: string }[] };
}

async function call(bearer: string, name: string, args: Record<string, unknown> = {}) {
  const result = await mcpRpc(bearer, 'tools/call', { name, arguments: args });
  return {
    isError: result.isError === true,
    status: result.structuredContent?.status,
    text: result.content?.[0]?.text ?? '',
    data: result.structuredContent?.data,
  } as ToolResult;
}

// mcpRpc, with catalog mode as an option.
async function rpc(
  bearer: string,
  method: string,
  params: Record<string, unknown> = {},
  catalog = false,
) {
  const res = await app.handle(
    new Request(`http://localhost/mcp${catalog ? '?tools=catalog' : ''}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
  );
  const text = await res.text();
  return JSON.parse(text.slice(text.indexOf('data: ') + 6)).result;
}

async function listed(bearer: string, catalog = false): Promise<string[]> {
  const result = await rpc(bearer, 'tools/list', {}, catalog);
  return (result.tools as { name: string }[]).map((tool) => tool.name);
}

// Every key of a JSON value, at any depth.
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

async function keyOf(userId: string) {
  return (await auth.api.createApiKey({ body: { userId, name: 'admin-tools' } })).key;
}

async function setMcpAdminTools(api: Api, mcpAdminTools: boolean) {
  expect((await api.god['mcp-settings'].put({ mcpAdminTools })).status).toBe(200);
}

// The first account is the instance owner; the second is a plain user.
async function setup() {
  const god = await signUpTestUser({ name: 'Root' });
  const godApi = authedApi(god.cookie);
  const person = await signUpTestUser({ name: 'Plain' });
  return {
    god,
    godApi,
    godKey: await keyOf(god.userId),
    person,
    personApi: authedApi(person.cookie),
    personKey: await keyOf(person.userId),
  };
}

describe('MCP instance admin tools', () => {
  beforeEach(resetDb);

  it('tags every admin tool, and never the route that turns them on', () => {
    const admin = routeTools(app).filter((tool) => tool.admin);
    expect(admin.map((tool) => tool.name).sort()).toEqual([...ADMIN_TOOLS].sort());
    for (const tool of admin) {
      expect(tool.path.startsWith('/god/')).toBe(true);
      expect(tool.description.startsWith('Instance admin only.')).toBe(true);
    }
    expect(routeTools(app).some((tool) => tool.path === '/god/mcp-settings')).toBe(false);
    // Every non-admin tool stays off /god.
    expect(routeTools(app).some((tool) => !tool.admin && tool.path.startsWith('/god/'))).toBe(
      false,
    );
  });

  it('marks the tools that cut off or remove accounts and roles as destructive', () => {
    const byName = new Map(routeTools(app).map((tool) => [tool.name, tool]));
    for (const name of ['deactivate_instance_user', 'delete_instance_user', 'delete_system_role']) {
      expect(byName.get(name)!.annotations.destructiveHint).toBe(true);
    }
    expect(byName.get('list_instance_users')!.annotations.readOnlyHint).toBe(true);
  });

  it('starts off, and only the instance owner reads or changes the setting', async () => {
    const { godApi, personApi } = await setup();
    expect((await godApi.god['mcp-settings'].get()).data).toEqual({ mcpAdminTools: false });
    expect((await personApi.god['mcp-settings'].get()).status).toBe(403);
    expect((await personApi.god['mcp-settings'].put({ mcpAdminTools: true })).status).toBe(403);

    await setMcpAdminTools(godApi, true);

    expect((await godApi.god['mcp-settings'].get()).data).toEqual({ mcpAdminTools: true });
  });

  it('while off, neither lists nor runs the admin tools, even for the owner', async () => {
    const { godKey } = await setup();

    const names = await listed(godKey);
    expect(names).toContain('list_projects');
    for (const name of ADMIN_TOOLS) expect(names).not.toContain(name);

    const refused = await call(godKey, 'list_instance_users');
    expect(refused.isError).toBe(true);
    const unknown = await call(godKey, 'no_such_tool');
    expect(refused.text).toBe(unknown.text.replace('no_such_tool', 'list_instance_users'));
  });

  it('while off, keeps them out of catalog mode: discover and execute', async () => {
    const { godKey } = await setup();

    const names = await listed(godKey, true);
    for (const name of ADMIN_TOOLS) expect(names).not.toContain(name);

    const found = await rpc(
      godKey,
      'tools/call',
      { name: 'discover', arguments: { query: 'list_instance_users' } },
      true,
    );
    const tools = (found.structuredContent.data.tools as { name: string }[]).map((t) => t.name);
    expect(tools).not.toContain('list_instance_users');

    const executed = await rpc(
      godKey,
      'tools/call',
      { name: 'execute_read', arguments: { name: 'list_instance_users' } },
      true,
    );
    expect(executed.isError).toBe(true);
    expect(executed.content[0].text).toContain('Unknown tool: list_instance_users');
  });

  it('while on, lists them for the owner and runs them', async () => {
    const { godApi, godKey, person } = await setup();
    await setMcpAdminTools(godApi, true);

    const names = await listed(godKey);
    for (const name of ADMIN_TOOLS) expect(names).toContain(name);

    const users = await call(godKey, 'list_instance_users', { search: person.email });
    expect(users.status).toBe(200);
    expect(users.data.items.map((u) => u.id)).toEqual([person.userId]);

    const off = await call(godKey, 'deactivate_instance_user', { userId: person.userId });
    expect(off.status).toBe(200);
    expect(off.data.active).toBe(false);
    const on = await call(godKey, 'reactivate_instance_user', { userId: person.userId });
    expect(on.status).toBe(200);
    expect(on.data.active).toBe(true);
  });

  it('while on, runs them in catalog mode through discover and execute', async () => {
    const { godApi, godKey } = await setup();
    await setMcpAdminTools(godApi, true);

    const found = await rpc(
      godKey,
      'tools/call',
      { name: 'discover', arguments: { query: 'deactivate_instance_user' } },
      true,
    );
    expect(found.structuredContent.data.tools[0]).toMatchObject({
      name: 'deactivate_instance_user',
      execute: 'execute_destructive',
    });

    const roles = await rpc(
      godKey,
      'tools/call',
      { name: 'execute_read', arguments: { name: 'list_system_roles' } },
      true,
    );
    expect(roles.isError).toBeFalsy();
    expect(roles.structuredContent.status).toBe(200);
  });

  it("works with the owner's MCP OAuth token too", async () => {
    const { god, godApi } = await setup();
    await setMcpAdminTools(godApi, true);
    const token = await mcpAccessToken(god.cookie);

    expect(await listed(token)).toContain('list_instance_users');
    expect((await call(token, 'list_instance_teams')).status).toBe(200);
  });

  it('while on, neither lists nor runs them for a user who is not the owner', async () => {
    const { godApi, personKey } = await setup();
    await setMcpAdminTools(godApi, true);

    const names = await listed(personKey);
    for (const name of ADMIN_TOOLS) expect(names).not.toContain(name);
    const refused = await call(personKey, 'list_instance_users');
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('Unknown tool: list_instance_users');
  });

  it("never offers them to an agent key, even one of the owner's agents", async () => {
    const { godApi } = await setup();
    await setMcpAdminTools(godApi, true);
    await createProject(godApi, { key: 'OPS', name: 'Operations' });
    const created = await createAgent(godApi, 'OPS', {
      name: 'Ops Bot',
      username: 'ops',
      kind: 'external',
    });
    const agentKey = created.data!.apiKey!;

    const names = await listed(agentKey);
    expect(names).toContain('list_projects');
    for (const name of ADMIN_TOOLS) expect(names).not.toContain(name);
    expect((await call(agentKey, 'list_instance_users')).text).toContain(
      'Unknown tool: list_instance_users',
    );
  });

  it('returns no secret from any read it offers', async () => {
    const { godApi, godKey, person } = await setup();
    await setMcpAdminTools(godApi, true);
    await createProject(godApi, { key: 'OPS', name: 'Operations' });
    const teamId = (await godApi.teams.get()).data![0].id;
    const projectId = (await godApi.projects.get()).data!.find((p) => p.key === 'OPS')!.id;

    const ids: Record<string, Record<string, unknown>> = {
      get_instance_user: { userId: person.userId },
      get_instance_project: { projectId },
      get_instance_team: { teamId },
      list_instance_team_projects: { teamId },
      list_instance_team_members: { teamId },
    };
    const reads = routeTools(app).filter((tool) => tool.admin && tool.method === 'GET');
    for (const tool of reads) {
      const result = await call(godKey, tool.name, ids[tool.name] ?? {});
      expect(result.status).toBe(200);
      for (const key of keysOf(JSON.parse(result.text))) {
        expect(key).not.toMatch(/secret|token|apikey|privatekey|^(smtp)?password$/i);
      }
    }
  });
});
