import { useState, type ReactNode } from 'react';
import { Link, useLocation } from '@tanstack/react-router';
import { LayoutDashboard, MessagesSquare, Cable, Shield, BellRing, Settings2, Info, ChevronRight, Menu, X, LogOut, LockKeyhole, UserRound, Radio } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Brand } from './brand';
import { useIdentity } from './auth';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
const navigation=[{to:'/dashboard',label:'Dashboard',icon:LayoutDashboard},{to:'/canais',label:'Canais',icon:Radio},{to:'/conexoes',label:'Conexões',icon:Cable},{to:'/moderacao',label:'Lives',icon:MessagesSquare},{to:'/eventos',label:'Eventos',icon:BellRing},{to:'/configuracoes',label:'Configurações',icon:Settings2},{to:'/sobre',label:'Sobre',icon:Info}] as const;
export function Shell({children,title}:{children:ReactNode;title:string}){
 const [open,setOpen]=useState(false);const {user}=useIdentity();const pathname=useLocation({select:l=>l.pathname});
 async function logout(){const {error}=await supabase.auth.signOut();if(error)toast.error('Não foi possível sair.');}
 return <div className="app-shell">{open&&<div className="sidebar-shade" onClick={()=>setOpen(false)}/>}
  <aside className={`sidebar ${open?'open':''}`}><div className="sidebar-brand"><Brand/><Button variant="ghost" size="icon" className="mobile-menu ml-auto" onClick={()=>setOpen(false)} aria-label="Fechar menu"><X/></Button></div>
  <nav className="sidebar-nav"><div className="nav-label">Workspace</div>{navigation.map(({to,label,icon:Icon})=><Button variant="ghost" asChild className={`nav-item ${pathname===to?'active':''}`} key={to}><Link to={to} onClick={()=>setOpen(false)}><Icon size={18}/>{label}{to==='/moderacao'&&<span className="nav-count">LIVE</span>}</Link></Button>)}</nav>
  <div className="sidebar-bottom"><div className="flex items-center gap-2 text-xs"><Shield size={14} className="text-highlight"/>Ambiente protegido</div><div className="subtitle mt-2">Acesso restrito · Login Google</div><div className="flex justify-between items-center mt-5"><span className="eyebrow">MOD CENTER</span><span className="text-xs text-muted-foreground font-mono">v1.0</span></div></div></aside>
  <div className="shell-main"><header className="topbar"><div className="flex items-center gap-2"><Button variant="ghost" size="icon" className="mobile-menu" aria-label="Abrir menu" onClick={()=>setOpen(true)}><Menu/></Button><div className="breadcrumb"><span className="crumb-home">Workspace</span><ChevronRight size={12} className="crumb-home"/><span className="text-foreground">{title}</span></div></div>
  <div className="topbar-actions"><span className="topbar-status text-xs text-muted-foreground flex gap-2 items-center"><LockKeyhole size={12}/>{user?'Sessão autenticada':'Acesso restrito'}</span><span className="top-divider"/><Button variant="ghost" size="icon" asChild title="Eventos"><Link to="/eventos" aria-label="Abrir eventos"><BellRing size={17}/></Link></Button>{user?<Button variant="ghost" size="icon" onClick={logout} title="Sair" aria-label="Sair da conta"><LogOut/></Button>:<Button variant="ghost" size="icon" asChild><Link to="/auth" aria-label="Entrar na conta"><span className="avatar"><UserRound size={16}/></span></Link></Button>}</div></header>
  <main className="content">{children}<footer className="footer"><span>© 2026 Bob Lost Setup Pro. Todos os direitos reservados.<small>MOD CENTER não é afiliado à Twitch ou ao YouTube.</small></span><span className="footer-status"><Radio size={12}/> {user?'Sessão ativa':'Aguardando autenticação'}</span></footer></main></div>
 </div>
}
