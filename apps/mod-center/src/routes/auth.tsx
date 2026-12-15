import { createFileRoute, Link } from '@tanstack/react-router';
import { Brand } from '@/components/mod-center/brand';
import { GoogleLogin, useIdentity } from '@/components/mod-center/auth';
import { Button } from '@/components/ui/button';
import { ShieldCheck, ArrowLeft } from 'lucide-react';
import { Shell } from '@/components/mod-center/shell';
export const Route=createFileRoute('/auth')({head:()=>({meta:[{title:'Acesso privado | MOD CENTER'},{name:'description',content:'Entre com sua conta Google autorizada para acessar o MOD CENTER.'},{property:'og:title',content:'Acesso privado | MOD CENTER'},{property:'og:description',content:'Login seguro na central de moderação.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary_large_image'}]}),component:Auth});
function Auth(){const {user}=useIdentity();return <Shell title="Acesso privado"><div className="auth-layout"><Brand/><div className="empty-icon mx-auto"><ShieldCheck/></div><h1>{user?'Verificar acesso':'Acesse sua central'}</h1><p>{user?'Sua identidade foi autenticada. O acesso ao workspace depende da autorização da sua conta.':'Entre com uma conta Google autorizada para gerenciar suas transmissões.'}</p>{user?<Button asChild><Link to="/dashboard">Ir para o Dashboard</Link></Button>:<GoogleLogin className="w-full"/>}<p className="text-xs mt-6">Workspace privado. Novas contas não recebem acesso automaticamente.</p><Button variant="link" asChild><Link to="/"><ArrowLeft/>Voltar à página inicial</Link></Button></div></Shell>}
