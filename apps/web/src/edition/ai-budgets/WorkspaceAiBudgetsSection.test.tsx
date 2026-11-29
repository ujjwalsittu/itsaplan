import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { JSDOM } from 'jsdom';
import common from '../../../messages/en/common.json';
import sections from '../../../messages/en/sections.json';
import edition from '../messages/en.json';
import { formatCost } from '@/features/agent-analytics/utils/format';
import type { AiBudget, WorkspaceAiBudgets } from './aiBudgets.service';

const budget = (patch: Partial<AiBudget>): AiBudget => ({
  id: 1,
  scope: 'workspace',
  teamId: null,
  agentId: null,
  name: 'Acme',
  monthlyLimitUsd: 100,
  spent: 40,
  left: 60,
  usedUp: false,
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
  ...patch,
});

const withLimit: WorkspaceAiBudgets = {
  month: '2026-11',
  spent: 40,
  limit: 100,
  left: 60,
  forecast: 41.38,
  dailySpend: [
    { day: '2026-11-01', cost: 10 },
    { day: '2026-11-02', cost: 30 },
  ],
  budgets: [
    budget({}),
    budget({
      id: 3,
      scope: 'team',
      teamId: 5,
      name: 'Azeonics',
      monthlyLimitUsd: 30,
      spent: 32,
      left: 0,
      usedUp: true,
    }),
  ],
};

const withoutLimit: WorkspaceAiBudgets = {
  ...withLimit,
  limit: null,
  left: null,
  budgets: [],
};

let dom: JSDOM;
let root: Root;
let originals: Map<string, PropertyDescriptor | undefined>;
let calls: { method: string; path: string; body: unknown }[];

const wait = (ms = 20) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function render(data: WorkspaceAiBudgets) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const path = new URL(String(input)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (path.endsWith('/ai-budgets') && method === 'GET') return Response.json(data);
    if (path === '/teams')
      return Response.json([
        { id: 5, workspaceId: 1, name: 'Azeonics' },
        { id: 6, workspaceId: 1, name: 'Bravo' },
      ]);
    return Response.json(budget({ id: 9, ...body }));
  }) as typeof fetch;
  const { default: WorkspaceAiBudgetsSection } = await import('./WorkspaceAiBudgetsSection');
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.getElementById('root')!);
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  await act(async () =>
    root.render(
      <NextIntlClientProvider locale="en" messages={{ common, sections, edition }} timeZone="UTC">
        <QueryClientProvider client={client}>
          <WorkspaceAiBudgetsSection workspaceId={1} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    ),
  );
  await wait();
}

const text = () => document.body.textContent ?? '';
const figure = (key: string) => document.querySelector(`[data-figure="${key}"]`)?.textContent;
const writes = () => calls.filter((call) => call.method !== 'GET');

async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  });
}

const button = (label: string) =>
  [...document.querySelectorAll('button')].find(
    (b) => b.textContent === label || b.getAttribute('aria-label') === label,
  )!;

async function type(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!;
  await act(async () => {
    setValue.set!.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://planner.test/',
    pretendToBeVisual: true,
  });
  Object.assign(dom.window, { __ITSAPLAN_ENV__: { apiUrl: 'http://api.test' } });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLFormElement: dom.window.HTMLFormElement,
    DocumentFragment: dom.window.DocumentFragment,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  originals = new Map(
    [...Object.keys(globals), 'fetch'].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, value });
  calls = [];
});

afterEach(async () => {
  await act(() => root.unmount());
  await wait(5);
  dom.window.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe('WorkspaceAiBudgetsSection', () => {
  it('shows the four figures of the month and the budgets', async () => {
    await render(withLimit);
    assert.ok(calls[0].path === '/workspaces/1/ai-budgets');
    assert.equal(figure('spent'), formatCost(40));
    assert.equal(figure('limit'), formatCost(100));
    assert.equal(figure('left'), formatCost(60));
    assert.equal(figure('forecast'), formatCost(41.38));
    assert.ok(text().includes('Acme'));
    assert.ok(text().includes('Azeonics'));
    assert.ok(text().includes(`${formatCost(32)} of ${formatCost(30)}`));
    assert.ok(text().includes(edition.aiBudgets.note));
  });

  it('marks only a used-up budget', async () => {
    await render(withLimit);
    const usedUp = (id: number) =>
      document
        .querySelector(`[data-budget="${id}"]`)
        ?.textContent?.includes(edition.aiBudgets.usedUp);
    assert.equal(usedUp(3), true);
    assert.equal(usedUp(1), false);
  });

  it('says there is no limit without a workspace budget', async () => {
    await render(withoutLimit);
    assert.equal(figure('limit'), edition.aiBudgets.noLimit);
    assert.equal(figure('left'), edition.aiBudgets.noLimit);
    assert.ok(text().includes(edition.aiBudgets.empty));
  });

  it('adds a workspace budget', async () => {
    await render(withoutLimit);
    await click(button(edition.aiBudgets.add));
    await type('ai-budget-limit', '25');
    await click(button(common.add));
    assert.deepEqual(writes(), [
      {
        method: 'POST',
        path: '/workspaces/1/ai-budgets',
        body: { scope: 'workspace', monthlyLimitUsd: 25 },
      },
    ]);
  });

  it('refuses a limit of 0', async () => {
    await render(withoutLimit);
    await click(button(edition.aiBudgets.add));
    await type('ai-budget-limit', '0');
    assert.equal(button(common.add).disabled, true);
  });

  it('refuses a limit below one cent or above one million', async () => {
    await render(withoutLimit);
    await click(button(edition.aiBudgets.add));
    for (const [value, disabled] of [
      ['0.009', true],
      ['0.01', false],
      ['1000000', false],
      ['1000000.01', true],
    ] as const) {
      await type('ai-budget-limit', value);
      assert.equal(button(common.add).disabled, disabled, value);
    }
  });

  it('offers only the teams without a budget', async () => {
    await render(withLimit);
    await click(button(edition.aiBudgets.add));
    const field = document.getElementById('ai-budget-team')!.parentElement!;
    const teams = [...field.querySelectorAll('select option')]
      .map((option) => option.textContent)
      .filter(Boolean);
    assert.deepEqual(teams, ['Bravo']);
  });

  it('changes the limit of a budget', async () => {
    await render(withLimit);
    await click(
      document.querySelector('[data-budget="3"]')!.querySelector(`[aria-label="${common.edit}"]`)!,
    );
    await type('ai-budget-limit', '45.5');
    await click(button(common.save));
    assert.deepEqual(writes(), [
      { method: 'PATCH', path: '/ai-budgets/3', body: { monthlyLimitUsd: 45.5 } },
    ]);
  });

  it('deletes a budget after the confirmation', async () => {
    await render(withLimit);
    await click(
      document
        .querySelector('[data-budget="3"]')!
        .querySelector(`[aria-label="${common.delete}"]`)!,
    );
    assert.deepEqual(writes(), []);
    await click(button(edition.aiBudgets.deleteDialog.confirm));
    assert.deepEqual(writes(), [{ method: 'DELETE', path: '/ai-budgets/3', body: undefined }]);
  });
});
