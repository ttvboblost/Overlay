import { createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { workspaceOptions } from '@/lib/mod-center/queries';
import { Shell } from '@/components/mod-center/shell';
import { ChatPage } from '@/components/mod-center/chat';
import { AccessError } from '@/components/mod-center/access-error';
export const Route=createFileRoute('/_authenticated/chat')({loader:({context})=>context.queryClient.ensureQueryData(workspaceOptions),head:()=>({meta:[{title:'Chat ao vivo | MOD CENTER'},{name:'description',content:'Chat unificado das suas transmissões Twitch e YouTube.'},{property:'og:title',content:'Chat ao vivo | MOD CENTER'},{property:'og:description',content:'Mensagens em tempo real com origem identificada.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary_large_image'}]}),component:Page,errorComponent:AccessError});
function Page(){const {data}=useSuspenseQuery(workspaceOptions);return <Shell title="Chat ao vivo"><ChatPage data={data}/></Shell>}
