import { Elysia, t } from 'elysia';
import { mcpTool } from '#mcp/generate';
import { noContent } from '#shared/http';
import { guards, entityGuard, requiresPermission } from '#shared/guards';
import { authContext } from '#shared/auth-context';
import { readableProjectIds, requireUser } from '#shared/access';
import { boundProjectId, isMcpRequest } from '#shared/mcp-request';
import { HttpError } from '#shared/lib';
import { accessErrors, commonErrors, errors } from '#shared/responses';
import {
  AddModuleIssuesResponse,
  CrossProjectModuleListResponse,
  ModuleListResponse,
  ModuleOptionListResponse,
  ModuleResponse,
  addModuleIssuesBody,
  createModuleBody,
  listModulesQuery,
  moduleIssueParams,
  moduleParams,
  updateModuleBody,
} from './model';
import {
  addIssuesToModule,
  createModule,
  deleteModule,
  getModule,
  getModuleProjectId,
  listModules,
  listModulesInProjects,
  removeIssueFromModule,
  updateModule,
} from './service';

export const moduleRoutes = new Elysia({
  name: 'modules',
  detail: { tags: ['Modules'] },
})
  .use(authContext)
  .use(guards)
  // Guard for routes that address a module by its own id (no :projectKey in the
  // path). Set `projectModule: "<action>"` in the route options.
  .macro({
    projectModule: entityGuard(
      'cycles',
      'Module not found',
      (p) => getModuleProjectId(Number(p.moduleId)),
      'modules',
    ),
  })

  .get(
    '/projects/:projectKey/modules',
    ({ project, query }) => listModules(project.id, query.search),
    {
      query: listModulesQuery,
      permission: ['cycles', 'read'],
      feature: 'modules',
      response: { 200: ModuleListResponse, ...commonErrors },
      detail: {
        summary: 'List modules',
        description: "List a project's modules in position order.",
        ...mcpTool('list_modules'),
      },
    },
  )

  // Fills the module picker on an issue. Read under work items: planning an issue
  // needs the names, not the module pages the `cycles` resource gates.
  .get(
    '/projects/:projectKey/modules/options',
    async ({ project }) => {
      const modules = await listModules(project.id);
      return modules.map((m) => ({ id: m.id, name: m.name, status: m.status }));
    },
    {
      permission: ['work_items', 'read'],
      feature: 'modules',
      response: { 200: ModuleOptionListResponse, ...accessErrors },
      detail: {
        summary: 'List module options',
        description:
          'The modules an issue can belong to: id, name and status. Needs only work_items read.',
        ...mcpTool('list_module_options'),
      },
    },
  )

  .post(
    '/projects/:projectKey/modules',
    async ({ project, body, set }) => {
      set.status = 201;
      return createModule(project.id, body);
    },
    {
      body: createModuleBody,
      permission: ['cycles', 'create'],
      feature: 'modules',
      response: { 201: ModuleResponse, ...commonErrors, ...errors(409) },
      detail: {
        summary: 'Create a module',
        description:
          'Create a module in a project. Issues join it through add_issues_to_module or moduleIds.',
        ...mcpTool('create_module'),
      },
    },
  )

  .get(
    '/modules',
    async ({ user, request }) => {
      const ids = await readableProjectIds(requireUser(user).id, [['cycles', 'read']], {
        mcpOnly: isMcpRequest(request.headers),
      });
      const bound = boundProjectId(request.headers);
      return listModulesInProjects(ids.filter((id) => bound == null || id === bound));
    },
    {
      response: { 200: CrossProjectModuleListResponse, ...errors(400, 401) },
      detail: {
        summary: 'List modules in all projects',
        description:
          'List the modules of all projects where you can read modules. Each module names its ' +
          "project. For one project, use list_modules. In an agent run, lists only the run's " +
          'project.',
        ...requiresPermission(['cycles', 'read']),
        ...mcpTool('list_modules_all_projects'),
      },
    },
  )

  .get(
    '/modules/:moduleId',
    async ({ params }) => {
      const found = await getModule(params.moduleId);
      if (!found) throw new HttpError(404, 'Module not found');
      return found;
    },
    {
      params: moduleParams,
      projectModule: 'read',
      response: { 200: ModuleResponse, ...commonErrors },
      detail: {
        summary: 'Get a module',
        description: 'Get a module by id.',
        ...mcpTool('get_module'),
      },
    },
  )

  .patch(
    '/modules/:moduleId',
    async ({ params, body }) => {
      const updated = await updateModule(params.moduleId, body);
      if (!updated) throw new HttpError(404, 'Module not found');
      return updated;
    },
    {
      params: moduleParams,
      body: updateModuleBody,
      projectModule: 'edit',
      response: { 200: ModuleResponse, ...commonErrors, ...errors(409) },
      detail: {
        summary: 'Update a module',
        description: 'Update a module. position moves it in the list; lower comes first.',
        ...mcpTool('update_module'),
      },
    },
  )

  .delete(
    '/modules/:moduleId',
    async ({ params }) => {
      await deleteModule(params.moduleId);
      return noContent();
    },
    {
      params: moduleParams,
      projectModule: 'delete',
      response: { 204: t.Void(), ...commonErrors },
      detail: {
        summary: 'Delete a module',
        description: 'Delete a module. Its issues stay, and leave the module.',
        ...mcpTool('delete_module', { destructiveHint: true }),
      },
    },
  )

  .post(
    '/modules/:moduleId/issues',
    async ({ params, body, user }) => ({
      added: await addIssuesToModule(params.moduleId, body.issueIds, requireUser(user).id),
    }),
    {
      params: moduleParams,
      body: addModuleIssuesBody,
      projectModule: 'edit',
      response: { 200: AddModuleIssuesResponse, ...commonErrors },
      detail: {
        summary: 'Add issues to a module',
        description:
          'Add issues of the same project to a module. An issue already in it is ignored; ' +
          'added is the number newly added.',
        ...mcpTool('add_issues_to_module'),
      },
    },
  )

  .delete(
    '/modules/:moduleId/issues/:issueId',
    async ({ params, user }) => {
      await removeIssueFromModule(params.moduleId, params.issueId, requireUser(user).id);
      return noContent();
    },
    {
      params: moduleIssueParams,
      projectModule: 'edit',
      response: { 204: t.Void(), ...commonErrors },
      detail: {
        summary: 'Remove an issue from a module',
        description: 'Remove an issue from a module. The issue itself stays.',
        ...mcpTool('remove_issue_from_module'),
      },
    },
  );
