import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { JSDOM } from 'jsdom';
import god from '../../../../../messages/en/god.json';
import common from '../../../../../messages/en/common.json';

// The switch that gives the instance owner's MCP clients the admin tools saves on change.

let dom: JSDOM;
let root: Root;
let queryClient: QueryClient;
let originals: Map<string, PropertyDescriptor | undefined>;
let originalFetch: typeof fetch;
let calls: { method: string; path: string; body: unknown }[];

const wait = (ms = 20) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function render(mcpAdminTools: boolean) {
  const { default: GodMcpSection } = await import('./GodMcpSection');
  await act(async () =>
    root.render(
      <NextIntlClientProvider locale="en" messages={{ god, common }} timeZone="UTC">
        <QueryClientProvider client={queryClient}>
          <GodMcpSection settings={{ mcpAdminTools }} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    ),
  );
  await wait();
}

const theSwitch = () => document.querySelector<HTMLButtonElement>('button[role="switch"]')!;

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  });
}

beforeEach(async () => {
  dom = new JSDOM('<div id="root"></div>', {
    url: 'https://planner.test/god/general',
    pretendToBeVisual: true,
  });
  dom.window.__ITSAPLAN_ENV__ = { apiUrl: 'http://api.test', privacyUrl: '', termsUrl: '' };
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLFormElement: dom.window.HTMLFormElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    CustomEvent: dom.window.CustomEvent,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  originals = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, value });
  originalFetch = globalThis.fetch;
  calls = [];
  globalThis.fetch = (async (input, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method ?? 'GET', path: new URL(String(input)).pathname, body });
    return Response.json(body ?? {});
  }) as typeof fetch;
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.getElementById('root')!);
  queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
});

afterEach(async () => {
  await act(() => root.unmount());
  await wait(5);
  queryClient.clear();
  globalThis.fetch = originalFetch;
  dom.window.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe('GodMcpSection', () => {
  it('shows the setting and its explanation', async () => {
    await render(false);
    assert.equal(theSwitch().getAttribute('aria-checked'), 'false');
    assert.equal(theSwitch().getAttribute('aria-label'), god.general.mcpAdminTools);
    assert.ok(document.body.textContent?.includes(god.general.mcpAdminToolsHint));
  });

  it('turns the admin tools on', async () => {
    await render(false);
    await click(theSwitch());
    assert.deepEqual(calls, [
      { method: 'PUT', path: '/god/mcp-settings', body: { mcpAdminTools: true } },
    ]);
  });

  it('turns the admin tools off', async () => {
    await render(true);
    assert.equal(theSwitch().getAttribute('aria-checked'), 'true');
    await click(theSwitch());
    assert.deepEqual(calls, [
      { method: 'PUT', path: '/god/mcp-settings', body: { mcpAdminTools: false } },
    ]);
  });
});
