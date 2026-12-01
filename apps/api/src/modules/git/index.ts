import { Elysia, t } from 'elysia';
import { mcpTool } from '#mcp/generate';
import { guards } from '#shared/guards';
import { isMcpRequest } from '#shared/mcp-request';
import { authContext } from '#shared/auth-context';
import { noContent } from '#shared/http';
import { accessErrors, commonErrors, errors } from '#shared/responses';
import {
  AvailableGitRepositoryPageResponse,
  BackfillPullRequestsResponse,
  DevelopmentRepositoryResponse,
  GitProviderConnectionListResponse,
  GitManagedRepositoryResponse,
  GitProviderConnectionResponse,
  GitSettingsResponse,
  GitUserMappingResponse,
  GitUserMappingSuggestionsResponse,
  ImportRepositoryIssuesResponse,
  RepositoryMappingResponse,
  availableRepositoriesQuery,
  connectRepositoriesBody,
  createGitProviderConnectionBody,
  gitManagedRepositoryParams,
  gitProviderConnectionParams,
  gitUserMappingParams,
  importRepositoryIssuesBody,
  managedRepositoryParams,
  setGitUserMappingBody,
  teamGitProviderConnectionParams,
  updateGitSettingsBody,
  updateManagedRepositoryBody,
} from './model';
import { getOrCreateGitSettings, regenerateGitSecret, updateGitSettings } from './service';
import {
  connectGitProvider,
  connectRepositories,
  disconnectGitProvider,
  disconnectRepository,
  getRepositoryMapping,
  listAvailableRepositories,
  listDevelopmentRepositories,
  listGitProviderConnections,
  listTeamGitProviderConnections,
  reconcileManagedWebhooks,
  updateManagedRepository,
} from './connections-service';
import { importRepositoryIssues } from './issue-sync';
import { backfillPullRequestLinks } from './handler';
import {
  deleteGitUserMapping,
  listGitUserMappings,
  setGitUserMapping,
  suggestGitUserMappings,
} from './user-mapping';

// The webhook secret is shown in the web app only: an MCP call reads the settings without it.
function forCaller<T extends { secret: string }>(settings: T, request: Request): T {
  return isMcpRequest(request.headers) ? { ...settings, secret: '' } : settings;
}

export const gitSettingsRoutes = new Elysia({
  name: 'git-settings',
  detail: { tags: ['Git'] },
})
  .use(authContext)
  .use(guards)
  .get(
    '/teams/:teamId/settings/git/connections',
    ({ membership }) => listTeamGitProviderConnections(membership.teamId),
    {
      teamManager: true,
      response: { 200: GitProviderConnectionListResponse, ...accessErrors },
      detail: {
        summary: 'List team Git provider accounts',
        description:
          "The team's connected Git provider accounts, each with the repositories it serves. " +
          'Tokens are never returned. For a team owner or manager.',
        ...mcpTool('list_git_connections'),
      },
    },
  )
  .post(
    '/teams/:teamId/settings/git/connections',
    async ({ membership, body, set }) => {
      const connection = await connectGitProvider(membership.teamId, body);
      set.status = 201;
      return connection;
    },
    {
      teamManager: true,
      body: createGitProviderConnectionBody,
      response: { 201: GitProviderConnectionResponse, ...commonErrors, ...errors(502) },
      detail: {
        summary: 'Connect or rotate a team Git provider account',
        description:
          'Connect an account of GitHub, GitLab, Gitea, Forgejo or Bitbucket with an access ' +
          'token, or replace the token of the account already connected. `baseUrl` is the ' +
          'instance address for a self-hosted provider. The provider is asked who the token ' +
          'belongs to first. The token is written only: no response returns it. For a team ' +
          'owner or manager.',
        ...mcpTool('create_git_connection', { openWorldHint: true }),
      },
    },
  )
  .delete(
    '/teams/:teamId/settings/git/connections/:connectionId',
    async ({ membership, params }) => {
      await disconnectGitProvider(membership.teamId, params.connectionId);
      return noContent();
    },
    {
      teamManager: true,
      params: teamGitProviderConnectionParams,
      response: { 204: t.Void(), ...commonErrors, ...errors(502) },
      detail: {
        summary: 'Disconnect a team Git provider account and its managed webhooks',
        description:
          'Remove a connected account, its repositories from every project and the webhooks ' +
          'Plan installed through it. For a team owner or manager.',
        ...mcpTool('delete_git_connection', { openWorldHint: true }),
      },
    },
  )
  .get(
    '/teams/:teamId/settings/git/connections/:connectionId/user-mappings',
    ({ membership, params }) => listGitUserMappings(membership.teamId, params.connectionId),
    {
      teamManager: true,
      params: teamGitProviderConnectionParams,
      response: { 200: t.Array(GitUserMappingResponse), ...commonErrors },
      detail: {
        summary: 'List the user mappings of a team Git provider account',
        description:
          'The provider logins of the account mapped to members. Synced issue assignees go ' +
          'through these mappings both ways; an unmapped login is ignored. For a team owner ' +
          'or manager.',
        ...mcpTool('list_git_user_mappings'),
      },
    },
  )
  .put(
    '/teams/:teamId/settings/git/connections/:connectionId/user-mappings',
    ({ membership, params, body }) =>
      setGitUserMapping(membership.teamId, params.connectionId, body),
    {
      teamManager: true,
      params: teamGitProviderConnectionParams,
      body: setGitUserMappingBody,
      response: { 200: t.Array(GitUserMappingResponse), ...commonErrors },
      detail: {
        summary: 'Map a provider login to a member',
        description:
          'Map a login of the account (such as a GitHub username) to a member of one of the ' +
          "team's projects. A login and a member each have one mapping: this replaces an " +
          'existing mapping of either. Returns every mapping. For a team owner or manager.',
        ...mcpTool('set_git_user_mapping', { idempotentHint: true }),
      },
    },
  )
  .delete(
    '/teams/:teamId/settings/git/connections/:connectionId/user-mappings/:providerLogin',
    async ({ membership, params }) => {
      await deleteGitUserMapping(membership.teamId, params.connectionId, params.providerLogin);
      return noContent();
    },
    {
      teamManager: true,
      params: gitUserMappingParams,
      response: { 204: t.Void(), ...commonErrors },
      detail: {
        summary: 'Remove the mapping of a provider login',
        description: 'Remove the member mapping of one login. For a team owner or manager.',
        ...mcpTool('delete_git_user_mapping'),
      },
    },
  )
  .get(
    '/teams/:teamId/settings/git/connections/:connectionId/user-mappings/suggestions',
    ({ membership, params }) => suggestGitUserMappings(membership.teamId, params.connectionId),
    {
      teamManager: true,
      params: teamGitProviderConnectionParams,
      response: { 200: GitUserMappingSuggestionsResponse, ...commonErrors, ...errors(502) },
      detail: {
        summary: 'Suggest user mappings for a team Git provider account',
        description:
          'The logins that may be assigned in the GitHub repositories of the account, up to ' +
          '100, each with the member it is mapped to and, while unmapped, the member whose ' +
          "email is the login's public email. Also lists the members a login can be mapped " +
          'to. Other providers list only the mapped logins. For a team owner or manager.',
        ...mcpTool('suggest_git_user_mappings', { readOnlyHint: true, openWorldHint: true }),
      },
    },
  )
  // Read on the same right as issues, whose development links already name these
  // repositories, so an agent on the default role can find where its project's code is.
  .get(
    '/projects/:projectKey/repositories',
    ({ project }) => listDevelopmentRepositories(project.id),
    {
      permission: ['work_items', 'read'],
      response: { 200: t.Array(DevelopmentRepositoryResponse), ...accessErrors },
      detail: {
        summary: 'List repositories connected to a project',
        description:
          'List the repositories connected to the project in its settings, with the provider ' +
          'and the address of the instance each one is on.',
        ...mcpTool('list_project_repositories'),
      },
    },
  )
  .get(
    '/projects/:projectKey/settings/git',
    async ({ project, request }) => forCaller(await getOrCreateGitSettings(project.id), request),
    {
      permission: ['repositories', 'edit'],
      response: { 200: GitSettingsResponse, ...accessErrors },
      detail: {
        summary: "Get a project's repository integration settings",
        description:
          'Return whether the integration is on, the webhook endpoint and its secret, the ' +
          'pull request automations, and the repositories that delivered events. Over MCP the ' +
          'secret is empty: it is shown in the web app only.',
        ...mcpTool('get_project_git_settings'),
      },
    },
  )
  .patch(
    '/projects/:projectKey/settings/git',
    async ({ project, body, request }) =>
      forCaller(await updateGitSettings(project.id, body), request),
    {
      permission: ['repositories', 'edit'],
      body: updateGitSettingsBody,
      response: { 200: GitSettingsResponse, ...commonErrors },
      detail: {
        summary: "Update a project's repository integration settings",
        description:
          'Turn the integration on or off, and set the columns an issue moves to when a ' +
          'linked pull request opens or is marked ready, is a draft, gets a review request, or ' +
          'merges (column ids from get_project). Null turns a move off, except for the merge, ' +
          'where it means the first completed column. Issues only move forward ' +
          'and never leave a completed or canceled column. Also sets whether closing words ' +
          'count and whether Plan comments back on the pull request. Returns the settings as ' +
          'get_project_git_settings does.',
        ...mcpTool('update_project_git_settings'),
      },
    },
  )
  .post(
    '/projects/:projectKey/settings/git/secret',
    async ({ project }) => {
      const settings = await regenerateGitSecret(project.id);
      await reconcileManagedWebhooks(project.id, settings);
      return settings;
    },
    {
      permission: ['repositories', 'edit'],
      response: { 200: GitSettingsResponse, ...accessErrors },
      detail: {
        summary: "Regenerate a project's repository webhook secret",
        description:
          'Replace the shared webhook secret and update every webhook managed through a provider connection.',
      },
    },
  )
  .get(
    '/projects/:projectKey/settings/git/connections',
    ({ project }) => listGitProviderConnections(project.id),
    {
      permission: ['repositories', 'edit'],
      response: { 200: GitProviderConnectionListResponse, ...accessErrors },
      detail: {
        summary: 'List team Git provider accounts available to a project',
        description:
          "List the Git provider accounts of the project's team, each with the repositories " +
          'connected to this project.',
        ...mcpTool('list_project_git_connections'),
      },
    },
  )
  .get(
    '/projects/:projectKey/settings/git/connections/:connectionId/repositories',
    ({ project, params, query }) =>
      listAvailableRepositories(
        project.id,
        params.connectionId,
        query.page ?? 1,
        query.search ?? '',
      ),
    {
      permission: ['repositories', 'edit'],
      params: gitProviderConnectionParams,
      query: availableRepositoriesQuery,
      response: { 200: AvailableGitRepositoryPageResponse, ...commonErrors, ...errors(502) },
      detail: {
        summary: 'List repositories available through a Git provider connection',
        description:
          'Search repositories visible to the connected provider account and report which ' +
          'ones are already connected. Use an externalId in connect_git_repositories.',
        ...mcpTool('list_git_connection_repositories', { readOnlyHint: true, openWorldHint: true }),
      },
    },
  )
  .post(
    '/projects/:projectKey/settings/git/connections/:connectionId/repositories',
    async ({ project, params, body }) => {
      const { connection, connectedIds } = await connectRepositories(
        project.id,
        params.connectionId,
        body.externalIds,
      );
      for (const repositoryId of connectedIds) {
        // The repository is connected either way; "Link existing pull requests" retries.
        await backfillPullRequestLinks(project, repositoryId).catch(() => null);
      }
      return connection;
    },
    {
      permission: ['repositories', 'edit'],
      params: gitProviderConnectionParams,
      body: connectRepositoriesBody,
      response: { 200: GitProviderConnectionResponse, ...commonErrors, ...errors(502) },
      detail: {
        summary: 'Connect repositories and install their webhooks',
        description:
          'Add the selected repositories to the project and create or reconcile provider ' +
          'webhooks for pull request and CI events. While the integration is on, each new ' +
          'repository also links its open pull requests that name an issue.',
        ...mcpTool('connect_git_repositories', { openWorldHint: true }),
      },
    },
  )
  .delete(
    '/projects/:projectKey/settings/git/connections/:connectionId/repositories/:repositoryId',
    async ({ project, params }) => {
      await disconnectRepository(project.id, params.connectionId, params.repositoryId);
      return noContent();
    },
    {
      permission: ['repositories', 'edit'],
      params: gitManagedRepositoryParams,
      response: { 204: t.Void(), ...commonErrors, ...errors(502) },
      detail: {
        summary: 'Disconnect a repository and remove its managed webhook',
        description:
          'Delete the repository connection and remove the webhook that Plan installed at ' +
          'the provider.',
        ...mcpTool('disconnect_git_repository', { openWorldHint: true }),
      },
    },
  )
  .patch(
    '/projects/:projectKey/settings/git/repositories/:repositoryId',
    ({ project, params, body }) => updateManagedRepository(project.id, params.repositoryId, body),
    {
      permission: ['repositories', 'edit'],
      params: managedRepositoryParams,
      body: updateManagedRepositoryBody,
      response: { 200: GitManagedRepositoryResponse, ...commonErrors, ...errors(502) },
      detail: {
        summary: "Update a connected repository's issue sync",
        description:
          'Set the issue sync mode, the column new issues land in, comment sync, whether a ' +
          'new issue opens a GitHub issue (createIssues), and the project label and issue ' +
          'type each repository label becomes. labelMappings replaces every mapping.',
        ...mcpTool('update_git_repository', { openWorldHint: true }),
      },
    },
  )
  .get(
    '/projects/:projectKey/settings/git/repositories/:repositoryId/mapping',
    ({ project, params }) => getRepositoryMapping(project.id, params.repositoryId),
    {
      permission: ['repositories', 'edit'],
      params: managedRepositoryParams,
      response: { 200: RepositoryMappingResponse, ...commonErrors, ...errors(502) },
      detail: {
        summary: "List a connected repository's labels and their mappings",
        description:
          "The repository's labels read from the provider, each with the project label and " +
          'issue type it becomes, for update_git_repository.',
        ...mcpTool('get_git_repository_mapping', { readOnlyHint: true, openWorldHint: true }),
      },
    },
  )
  .post(
    '/projects/:projectKey/settings/git/repositories/:repositoryId/issues/import',
    ({ project, params, body }) =>
      importRepositoryIssues(project.id, params.repositoryId, body.page ?? 1),
    {
      permission: ['repositories', 'edit'],
      params: managedRepositoryParams,
      body: importRepositoryIssuesBody,
      response: { 200: ImportRepositoryIssuesResponse, ...commonErrors, ...errors(502) },
      detail: {
        summary: "Import one page of a connected repository's open issues",
        description:
          'Create an issue for each open repository issue on the page that has none yet. ' +
          'Call again with nextPage until it is null.',
        ...mcpTool('import_git_repository_issues', { openWorldHint: true }),
      },
    },
  )
  .post(
    '/projects/:projectKey/settings/git/repositories/:repositoryId/pull-requests/backfill',
    ({ project, params }) => backfillPullRequestLinks(project, params.repositoryId),
    {
      permission: ['repositories', 'edit'],
      params: managedRepositoryParams,
      response: { 200: BackfillPullRequestsResponse, ...commonErrors, ...errors(502) },
      detail: {
        summary: "Link a connected repository's open pull requests",
        description:
          'Read up to 300 open pull requests of the repository and link each one to the ' +
          'issues its title, body or branch names. Moves no issue. Safe to repeat.',
        ...mcpTool('backfill_git_repository_pull_requests', { openWorldHint: true }),
      },
    },
  );
