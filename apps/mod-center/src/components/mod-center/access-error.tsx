import { Shell } from './shell';
import { EmptyState } from './dashboard';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Link, type ErrorComponentProps } from '@tanstack/react-router';
export function AccessError({reset}:ErrorComponentProps){return <Shell title="Acesso protegido"><EmptyState icon={ShieldAlert} title="Não foi possível acessar esta área" description="Verifique se sua conta está autorizada e se a sua sessão continua ativa."><div className="flex gap-3"><Button onClick={reset} variant="outline">Tentar novamente</Button><Button asChild><Link to="/auth">Verificar conta</Link></Button></div></EmptyState></Shell>}
