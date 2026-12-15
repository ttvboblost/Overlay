import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Plus, Radio, RefreshCw, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState, Heading } from './dashboard';
import { ChatPage } from './chat';
import { channelLiveOptions } from '@/lib/mod-center/channels.queries';
import type { Channel } from '@/lib/mod-center/channels.queries';
import { playerUrl } from '@/lib/mod-center/channels';
import type { Workspace } from '@/lib/mod-center/queries';

type Selection = { channel?: string; twitch?: string; youtube?: string };
const statusLabel = (s?: string) => s === 'live' ? 'AO VIVO' : s === 'offline' ? 'OFFLINE' : s === 'unavailable' ? 'INDISPONÍVEL' : 'NÃO VERIFICADO';

export function ModerationWorkspace({ data, channels, selection }: { data: Workspace; channels: Channel[]; selection: Selection }) {
  const navigate = useNavigate();
  const legacy = channels.find(c => c.id === selection.channel);
  const tw = channels.find(c => c.platform === 'twitch' && c.id === (selection.twitch ?? (legacy?.platform === 'twitch' ? legacy.id : '')));
  const yt = channels.find(c => c.platform === 'youtube' && c.id === (selection.youtube ?? (legacy?.platform === 'youtube' ? legacy.id : '')));
  const [hostname, setHostname] = useState('');
  const [watch, setWatch] = useState<'twitch' | 'youtube'>(tw ? 'twitch' : 'youtube');
  const twQuery = useQuery({ ...channelLiveOptions(tw?.id ?? ''), enabled: Boolean(tw) });
  const ytQuery = useQuery({ ...channelLiveOptions(yt?.id ?? ''), enabled: Boolean(yt) });
  const twLive = twQuery.data?.live, ytLive = ytQuery.data?.live;
  const view = watch === 'twitch' ? (tw ? 'twitch' : 'youtube') : (yt ? 'youtube' : 'twitch');
  const shown = view === 'twitch' ? tw : yt, live = view === 'twitch' ? twLive : ytLive;

  useEffect(() => setHostname(window.location.hostname), []);

  const embedUrl = useMemo(() => {
    if (!shown || !hostname) return '';
    if (view === 'youtube' && !live?.videoId) return '';
    return playerUrl(view, shown.login, live?.videoId ?? '', hostname);
  }, [shown, view, hostname, live?.videoId]);

  function select(platform: 'twitch' | 'youtube', id: string) {
    const next = { twitch: tw?.id ?? '', youtube: yt?.id ?? '', [platform]: id };
    if (id) setWatch(platform);
    void navigate({ to: '/moderacao', search: { ...(next.twitch ? { twitch: next.twitch } : {}), ...(next.youtube ? { youtube: next.youtube } : {}) } });
  }
  const fetching = twQuery.isFetching || ytQuery.isFetching;
  const picker = (platform: 'twitch' | 'youtube', current?: Channel) => <label className="field"><span>{platform === 'twitch' ? 'Canal Twitch' : 'Canal YouTube'}</span><select aria-label={platform === 'twitch' ? 'Canal Twitch para moderar' : 'Canal YouTube para moderar'} value={current?.id ?? ''} onChange={e => select(platform, e.target.value)}><option value="">Nenhum</option>{channels.filter(c => c.platform === platform).map(c => <option key={c.id} value={c.id}>{c.custom_name || c.display_name}</option>)}</select></label>;

  return <section className="moderation-live" aria-label="Área de moderação ao vivo">
    <Heading title="Lives" subtitle="Twitch e YouTube no mesmo chat, com a transmissão que você escolher.">
      <Button asChild variant="outline"><Link to="/canais"><Plus size={15} />Gerenciar canais</Link></Button>
    </Heading>
    <div className="toolbar moderation-selector">
      {picker('twitch', tw)}{picker('youtube', yt)}
      {(tw || yt) && <Button variant="outline" disabled={fetching} onClick={() => { if (tw) void twQuery.refetch(); if (yt) void ytQuery.refetch(); }}><RefreshCw size={15} />{fetching ? 'Verificando…' : 'Verificar transmissões'}</Button>}
    </div>
    {!channels.length ? <EmptyState icon={Radio} title="Cadastre seu primeiro canal" description="Adicione um canal Twitch ou YouTube para abrir a transmissão e o chat nesta área."><Button asChild><Link to="/canais"><Plus />Adicionar canal</Link></Button></EmptyState> : !shown ? <EmptyState icon={Video} title="Escolha seus canais para começar" description="Selecione um canal Twitch, um canal YouTube ou os dois. As mensagens de ambos aparecem juntas." /> : <div className="moderation-grid">
      <div className="player-panel">
        <div className="panel-heading"><div><span className={`status-dot ${live?.status === 'live' ? 'success' : ''}`} /><strong>{shown.custom_name || shown.display_name}</strong></div><Button variant="ghost" size="icon" asChild title="Abrir na plataforma"><a href={live?.url || shown.channel_url} target="_blank" rel="noopener noreferrer" aria-label={`Abrir ${shown.display_name} na plataforma`}><ExternalLink size={16} /></a></Button></div>
        {tw && yt && <div className="segment" role="group" aria-label="Transmissão exibida"><Button size="sm" variant="ghost" className={view === 'twitch' ? 'selected' : ''} onClick={() => setWatch('twitch')}>Assistir Twitch · {statusLabel(twLive?.status)}</Button><Button size="sm" variant="ghost" className={view === 'youtube' ? 'selected' : ''} onClick={() => setWatch('youtube')}>Assistir YouTube · {statusLabel(ytLive?.status)}</Button></div>}
        {embedUrl ? <iframe key={embedUrl} className="live-player" src={embedUrl} title={`Transmissão de ${shown.display_name}`} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen /> : <div className="player-empty"><Video size={32} /><strong>{view === 'youtube' ? 'Nenhuma transmissão selecionada' : 'Preparando o reprodutor'}</strong><p>{view === 'youtube' ? 'Verifique o status para localizar uma transmissão oficial ativa deste canal.' : 'O reprodutor oficial usará o domínio atual do navegador.'}</p></div>}
        <div className="live-details"><span className={`status-badge ${live?.status === 'live' ? 'is-live' : ''}`}>{statusLabel(live?.status)}</span>{live?.title && <p>{live.title}</p>}{live?.category && <span className="subtitle">{live.category}</span>}{live?.error && <p role="alert" className="subtitle">{live.error}</p>}</div>
      </div>
      <div className="moderation-chat"><ChatPage key={`${tw?.id ?? ''}:${yt?.id ?? ''}`} data={data} {...(tw ? { twitchChannel: tw } : {})} {...(yt ? { youtubeChannel: yt } : {})} {...(ytLive ? { youtubeLive: ytLive } : {})} embedded /></div>
    </div>}
  </section>;
}
