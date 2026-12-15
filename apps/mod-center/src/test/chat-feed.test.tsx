import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatFeed } from '@/components/mod-center/chat-feed';
import type { LiveMessage } from '@/lib/mod-center/chat';

const first: LiveMessage = { id: '1', platform: 'twitch', author: 'Pessoa', content: 'Primeira mensagem', time: '2026-01-01T00:00:00Z' };
const second: LiveMessage = { id: '2', platform: 'twitch', author: 'Pessoa', content: 'Segunda mensagem', time: '2026-01-01T00:00:01Z' };
const preferences = { highlight_links: true, highlight_caps: true };

describe('smart chat scrolling', () => {
  it('announces new messages while reading history and returns to the latest on demand', () => {
    const { rerender } = render(<ChatFeed messages={[first]} preferences={preferences} onRemove={vi.fn()} />);
    const feed = screen.getByRole('log', { name: 'Mensagens do chat' });
    Object.defineProperties(feed, {
      scrollHeight: { configurable: true, value: 800 },
      clientHeight: { configurable: true, value: 300 },
    });

    feed.scrollTop = 100;
    fireEvent.scroll(feed);
    rerender(<ChatFeed messages={[first, second]} preferences={preferences} onRemove={vi.fn()} />);

    const latest = screen.getByRole('button', { name: 'Novas mensagens ↓' });
    expect(latest).toBeVisible();
    fireEvent.click(latest);
    expect(screen.queryByRole('button', { name: 'Novas mensagens ↓' })).not.toBeInTheDocument();
    expect(feed.scrollTop).toBe(800);
  });
});
