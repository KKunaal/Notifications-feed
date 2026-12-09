// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_STATE_KEY } from '../lib/notifications';
import { NotificationBell } from './NotificationBell';

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const entries = [
  { id: 'n3', time: hoursAgo(1) },
  { id: 'n2', time: hoursAgo(2) },
  { id: 'n1', time: hoursAgo(3) },
];

const message = (type: string, reference: string) =>
  JSON.stringify({ header: { notification_type: type }, body: { short_reference: reference, amount: '25', currency: 'USD' } });

const notifications = [
  { id: 'n3', time: entries[0].time, message: message('transfer_completed_notification', 'BT-3'), signature: 'valid' },
  { id: 'n2', time: entries[1].time, message: message('payment_released_notification', 'P-2'), signature: 'unsigned' },
  { id: 'n1', time: entries[2].time, message: message('transfer_created_notification', 'BT-1'), signature: 'valid' },
];

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('view=index')) return json({ entries });
      return json({ notifications, pagination: { total_entries: 3, total_pages: 1, current_page: 1, per_page: 10 } });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const bell = () => screen.getByRole('button', { name: /^Notifications:/ });

describe('NotificationBell', () => {
  it('counts unread notifications from the browser cache', async () => {
    localStorage.setItem(READ_STATE_KEY, JSON.stringify({ readIds: ['n1'], readAllAt: null, lastOpenedAt: null }));
    render(<NotificationBell />);
    await waitFor(() => expect(bell()).toHaveProperty('textContent', '2'));
    expect(bell().getAttribute('aria-label')).toBe('Notifications: 2 unread');
  });

  it('opens a paginated panel, marks one read and then all read', async () => {
    render(<NotificationBell />);
    await waitFor(() => expect(bell().textContent).toBe('3'));

    fireEvent.click(bell());
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    await screen.findByText('Transfer completed');
    expect(panel.textContent).toContain('3 unread');
    expect(screen.getAllByText('New')).toHaveLength(3);
    expect(panel.textContent).toContain('Page 1 of 1');

    fireEvent.click(screen.getByText('Payment released'));
    await waitFor(() => expect(bell().textContent).toBe('2'));
    expect(JSON.parse(localStorage.getItem(READ_STATE_KEY) || '{}').readIds).toEqual(['n2']);
    expect(panel.querySelector('.json')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(bell().textContent).toBe(''));
    expect(bell().getAttribute('aria-label')).toBe('Notifications: 0 unread');
  });

  it('closes on Escape and shows nothing as new on the next open', async () => {
    render(<NotificationBell />);
    await waitFor(() => expect(bell().textContent).toBe('3'));
    fireEvent.click(bell());
    await screen.findByText('Transfer completed');
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(bell());
    await screen.findByText('Transfer completed');
    expect(screen.queryAllByText('New')).toHaveLength(0);
    expect(bell().textContent).toBe('3');
  });
});
