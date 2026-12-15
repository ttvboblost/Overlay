import { queryOptions } from '@tanstack/react-query';
import { listChannels, getChannelLive } from './channels.functions';
export const channelsOptions=queryOptions({queryKey:['mod-channels'],queryFn:()=>listChannels(),staleTime:30000,retry:false});
export const channelLiveOptions=(id:string)=>queryOptions({queryKey:['mod-live',id],queryFn:()=>getChannelLive({data:{id}}),staleTime:60000,retry:false});
export type Channel=Awaited<ReturnType<typeof listChannels>>[number];
