// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyDashboard } from '../domain';
import zh from '../messages/zh.json';
import { PricingMaintenance } from '../react/sections/workbench/pricing-maintenance';
import { useEffect } from 'react';

const candidate = {
  id: 'a'.repeat(64),
  exact: false,
  url: 'https://www.kimi.ai/resources/kimi-k3-1-pro-pricing',
  observedAt: '2026-11-28T12:00:00Z',
  verifiedFrom: Date.parse('2026-10-25T00:00:00Z'),
  missing: { model: 'k3.1-pro', source: 'claudeCode', firstSeen: Date.parse('2026-11-27T00:00:00Z'), tokens: 26185 },
  rate: {
    model: 'kimi-k3.1-pro',
    perMillion: { input: '2', output: '10', cacheRead: '0.2' },
    cacheWriteTtl: { '5m': '2', '1h': '4' },
  },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function ParentDialogHost({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div role="dialog" aria-label={zh.workbench.diagnosticsTitle}>
      <PricingMaintenance />
    </div>
  );
}

function renderMaintenance(onClose?: () => void) {
  const fetchMock = vi.fn((url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      return Promise.resolve(Response.json({ error: 'reauthentication_required' }, { status: 428 }));
    }
    return Promise.resolve(Response.json({ candidates: [candidate] }));
  });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }} timeZone="Asia/Singapore">
      {onClose ? <ParentDialogHost onClose={onClose} /> : <PricingMaintenance />}
    </NextIntlClientProvider>,
  );
  return fetchMock;
}

describe('PricingMaintenance date controls', () => {
  it('uses a compact custom calendar and submits the selected UTC date', async () => {
    const fetchMock = renderMaintenance();
    fireEvent.click(screen.getByRole('button', { name: zh.workbench.pricingMaintenance.title }));
    expect(await screen.findByText(candidate.rate.model)).toBeDefined();
    fireEvent.click(screen.getByText(candidate.missing.model));

    const confirm = screen.getByRole('button', { name: zh.workbench.pricingMaintenance.confirm });
    const trigger = screen.getByRole('button', { name: /参考费率生效日期/ });
    expect(document.querySelector('input[type="date"]')).toBeNull();
    expect(confirm.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(trigger);
    expect(screen.getByRole('grid')).toBeDefined();
    expect(document.activeElement?.getAttribute('data-date')).toBe('2026-10-25');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement?.getAttribute('data-date')).toBe('2026-10-24');
    fireEvent.click(screen.getByRole('gridcell', { name: '2026-10-24' }));
    expect(screen.queryByRole('grid')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.textContent).toContain('2026-10-24');

    fireEvent.click(confirm);
    expect(await screen.findByRole('button', { name: zh.workbench.pricingMaintenance.reauth })).toBeDefined();
    expect(fetchMock).toHaveBeenCalledWith('/api/dashboard/billing/pricing', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ id: candidate.id, effectiveFrom: Date.parse('2026-10-24T00:00:00Z') }),
    }));
  });

  it('closes only the calendar on Escape and lets the parent drawer handle the next Escape', async () => {
    const onClose = vi.fn();
    renderMaintenance(onClose);
    fireEvent.click(screen.getByRole('button', { name: zh.workbench.pricingMaintenance.title }));
    expect(await screen.findByText(candidate.rate.model)).toBeDefined();
    fireEvent.click(screen.getByText(candidate.missing.model));
    const trigger = screen.getByRole('button', { name: /参考费率生效日期/ });
    fireEvent.click(trigger);
    expect(screen.getByRole('grid')).toBeDefined();

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('grid')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: zh.workbench.diagnosticsTitle })).toBeDefined();
    expect(screen.getByRole('button', { name: zh.workbench.pricingMaintenance.confirm })).toBeDefined();

    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders pricing candidates without cacheWriteTtl by omitting 5m/1h cache-write fields', async () => {
    const openaiCandidate = {
      id: 'b'.repeat(64),
      exact: true,
      url: 'https://openai.com/api/pricing/',
      observedAt: '2026-11-28T12:00:00Z',
      missing: { model: 'gpt-6.3-astra', source: 'codex', firstSeen: Date.parse('2026-11-27T00:00:00Z'), tokens: 120000 },
      rate: {
        model: 'gpt-6.3-astra',
        perMillion: { input: '2.5', output: '15', cacheRead: '0.25' },
      },
    };
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ candidates: [openaiCandidate] }))));
    render(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }} timeZone="Asia/Singapore">
        <PricingMaintenance />
      </NextIntlClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: zh.workbench.pricingMaintenance.title }));
    expect((await screen.findAllByText('gpt-6.3-astra')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('$2.5')).toBeDefined();
    expect(screen.getByText('$15')).toBeDefined();
    expect(screen.getByText('$0.25')).toBeDefined();
    expect(screen.queryByText(zh.workbench.pricingMaintenance.write5m)).toBeNull();
    expect(screen.queryByText(zh.workbench.pricingMaintenance.write1h)).toBeNull();
  });

  it('renders expanded and fetches candidates immediately when defaultOpen is true', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(Response.json({ candidates: [candidate] })));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <NextIntlClientProvider locale="zh" messages={{ dashboard: zh }} timeZone="Asia/Singapore">
        <PricingMaintenance defaultOpen />
      </NextIntlClientProvider>,
    );

    expect(
      screen.getByRole('button', { name: zh.workbench.pricingMaintenance.title }).getAttribute('aria-expanded'),
    ).toBe('true');
    expect(await screen.findByText(candidate.rate.model)).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
