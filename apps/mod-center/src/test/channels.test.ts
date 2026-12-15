import { describe, expect, it } from 'vitest';
import { isActiveYouTubeLive, isAtChatEnd, parseChannelInput, playerUrl } from '@/lib/mod-center/channels';

describe('channel parsing and live players', () => {
  it('keeps Twitch and YouTube identifiers on their requested platforms', () => {
    expect(parseChannelInput('https://www.twitch.tv/BobLost', 'twitch')).toEqual({ platform: 'twitch', kind: 'login', value: 'boblost' });
    expect(parseChannelInput('@BobLost', 'youtube')).toEqual({ platform: 'youtube', kind: 'handle', value: '@BobLost' });
  });

  it('uses the real browser hostname as the Twitch player parent', () => {
    const url = new URL(playerUrl('twitch', 'bobs', '', 'boblostchats.lovable.app'));
    expect(url.searchParams.get('channel')).toBe('bobs');
    expect(url.searchParams.get('parent')).toBe('boblostchats.lovable.app');
  });

  it('embeds YouTube only when a concrete live video is available', () => {
    expect(playerUrl('youtube', '', '', 'localhost')).toBe('');
    expect(playerUrl('youtube', '', 'dQw4w9WgXcQ', 'localhost')).toContain('/embed/dQw4w9WgXcQ');
  });

  it('requires an active YouTube broadcast without an end time', () => {
    expect(isActiveYouTubeLive({ actualStartTime: '2026-01-01T00:00:00Z' }, 'live')).toBe(true);
    expect(isActiveYouTubeLive({ actualStartTime: '2026-01-01T00:00:00Z', actualEndTime: '2026-01-01T01:00:00Z' }, 'none')).toBe(false);
    expect(isActiveYouTubeLive({}, 'upcoming')).toBe(false);
  });

  it('detects when the reader is close enough to the newest chat message', () => {
    expect(isAtChatEnd(452, 300, 800)).toBe(true);
    expect(isAtChatEnd(100, 300, 800)).toBe(false);
  });
});
