import { describe, expect, it } from 'vitest';
import { sendLimit, sendPlatforms } from '@/lib/mod-center/chat';
describe('unified send rules', () => {
  it('limits Twitch to 500 and YouTube or both to 200 characters', () => {
    expect(sendLimit('twitch')).toBe(500);
    expect(sendLimit('youtube')).toBe(200);
    expect(sendLimit('both')).toBe(200);
  });
  it('sends to both platforms when "both" is chosen', () => {
    expect(sendPlatforms('both')).toEqual(['twitch', 'youtube']);
    expect(sendPlatforms('youtube')).toEqual(['youtube']);
  });
});
