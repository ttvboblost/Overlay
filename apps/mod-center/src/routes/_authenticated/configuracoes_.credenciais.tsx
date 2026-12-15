import { createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery, queryOptions } from '@tanstack/react-query';
import { getCredentialsStatus } from '@/lib/mod-center/workspace.functions';
import { Shell } from '@/components/mod-center/shell';
import { CredentialsPage } from '@/components/mod-center/credentials';
import { AccessError } from '@/components/mod-center/access-error';
const options=queryOptions({queryKey:['admin-credentials'],queryFn:()=>getCredentialsStatus(),staleTime:0,retry:false});
export const Route=createFileRoute('/_authenticated/configuracoes_/credenciais')({loader:({context})=>context.queryClient.fetchQuery(options),head:()=>({meta:[{title:'Credenciais de API | MOD CENTER'},{name:'description',content:'Administração protegida das credenciais do MOD CENTER.'},{property:'og:title',content:'Credenciais de API | MOD CENTER'},{property:'og:description',content:'Configuração segura de plataformas.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary_large_image'},{name:'robots',content:'noindex,nofollow'}]}),component:Page,errorComponent:AccessError});
function Page(){const {data}=useSuspenseQuery(options);return <Shell title="Credenciais de API"><CredentialsPage data={data}/></Shell>}
