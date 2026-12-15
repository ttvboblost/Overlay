import { describe, expect, it } from 'vitest';
import { parseTwitchMessage, parseYouTubeItem } from '@/lib/mod-center/chat';
const tags=(extra:string)=>`@display-name=Ana;id=11111111-1111-1111-1111-111111111111;tmi-sent-ts=1700000000000${extra}`;
describe('eventos do chat',()=>{
 it('resgate com texto na Twitch',()=>{expect(parseTwitchMessage(`${tags(';custom-reward-id=abc')} :ana!ana@ana PRIVMSG #ttv_boblost_ :beba água`)?.kind).toBe('reward');});
 it('mensagem destacada na Twitch',()=>{expect(parseTwitchMessage(`${tags(';msg-id=highlighted-message')} :ana!ana@ana PRIVMSG #ttv_boblost_ :oi`)?.kind).toBe('highlighted');});
 it('mensagem comum na Twitch',()=>{expect(parseTwitchMessage(`${tags('')} :ana!ana@ana PRIVMSG #ttv_boblost_ :oi`)?.kind).toBe('chat');});
 it('Super Chat no YouTube com valor',()=>{const m=parseYouTubeItem({id:'y',snippet:{type:'superChatEvent',publishedAt:'2026-01-01T00:00:00Z',superChatDetails:{amountDisplayString:'R$ 10,00',userComment:'valeu'}},authorDetails:{displayName:'Bia'}});expect(m?.kind).toBe('superchat');expect(m?.amount).toBe('R$ 10,00');});
});
