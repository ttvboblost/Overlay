import { useEffect, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Check, ChevronLeft, ChevronRight, Eye, LockKeyhole, MessagesSquare, Radio, ShieldCheck, Twitch, Youtube } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Brand } from './brand';
import { useIdentity } from './auth';
import dashboardCapture from '@/assets/dashboard-public.png.asset.json';

const slides = [
  { title: 'Dashboard', description: 'Captura real da central de controle.', image: dashboardCapture.url },
  { title: 'Meus Canais', description: 'Espaço reservado para uma captura real da tela validada.', image: '' },
  { title: 'Moderação ao vivo', description: 'Espaço reservado para uma captura real da tela validada.', image: '' },
];

export function LandingPage() {
  const { user } = useIdentity();
  const [slide, setSlide] = useState(0);

  useEffect(() => {
    const elements = document.querySelectorAll<HTMLElement>('[data-reveal]');
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      elements.forEach(element => element.classList.add('revealed'));
      return;
    }
    document.documentElement.classList.add('reveal-enabled');
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        entry.target.classList.add('revealed');
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.12 });
    elements.forEach(element => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  const current = slides[slide] ?? slides[0]!;
  const move = (direction: number) => setSlide(value => (value + direction + slides.length) % slides.length);

  return <div className="landing">
    <header className="landing-nav">
      <Link to="/" aria-label="MOD CENTER — página inicial"><Brand /></Link>
      <nav aria-label="Navegação principal">
        <a href="#recursos">Recursos</a><a href="#seguranca">Segurança</a><a href="#telas">Telas</a>
      </nav>
      <Button asChild variant="outline"><Link to={user ? '/dashboard' : '/auth'}>{user ? 'Abrir Dashboard' : 'Acesso privado'}<ArrowRight size={15} /></Link></Button>
    </header>

    <main>
      <section className="landing-hero">
        <div className="hero-copy" data-reveal>
          <span className="landing-kicker"><ShieldCheck size={15} /> Moderação profissional em uma só central</span>
          <h1>Sua comunidade no centro.<br /><span>Você no controle.</span></h1>
          <p>Acompanhe transmissões, organize canais e module conversas da Twitch e do YouTube em um workspace privado, claro e feito para ação.</p>
          <div className="hero-actions"><Button asChild size="lg"><Link to={user ? '/dashboard' : '/auth'}>{user ? 'Entrar no workspace' : 'Entrar com conta autorizada'}<ArrowRight /></Link></Button><Button asChild size="lg" variant="outline"><a href="#telas">Conhecer o MOD CENTER</a></Button></div>
          <div className="hero-trust"><span><Check size={14} /> Sem mensagens simuladas</span><span><Check size={14} /> APIs oficiais</span><span><Check size={14} /> Acesso autorizado</span></div>
        </div>
        <div className="hero-console" data-reveal aria-label="Visão dos recursos da central">
          <div className="console-top"><span className="status-dot success" /><span>WORKSPACE PROTEGIDO</span><LockKeyhole size={15} /></div>
          <div className="console-main"><div><Radio /><span>Transmissões</span><strong>AO VIVO</strong></div><div><MessagesSquare /><span>Conversas</span><strong>TEMPO REAL</strong></div><div><ShieldCheck /><span>Moderação</span><strong>CENTRALIZADA</strong></div></div>
          <div className="console-platforms"><span><Twitch size={18} /> Twitch</span><span><Youtube size={18} /> YouTube</span></div>
        </div>
      </section>

      <section className="landing-section" id="recursos" data-reveal>
        <div className="section-intro"><span className="landing-kicker">CONTROLE SEM COMPLEXIDADE</span><h2>Tudo o que a sua live exige.<br />Nada que distraia.</h2><p>Uma estrutura única para cuidar da audiência enquanto a transmissão acontece.</p></div>
        <div className="feature-grid">
          <article><Radio /><span>01</span><h3>Canais organizados</h3><p>Cadastre seus canais, defina favoritos, personalize nomes e encontre transmissões recentes.</p></article>
          <article><MessagesSquare /><span>02</span><h3>Chat em contexto</h3><p>Mensagens reais isoladas por canal, com histórico e rolagem inteligente para você não perder o fio.</p></article>
          <article><ShieldCheck /><span>03</span><h3>Moderação objetiva</h3><p>Vídeo e chat lado a lado, com ações que respeitam as permissões da conta conectada.</p></article>
        </div>
      </section>

      <section className="landing-section platform-section" data-reveal>
        <div className="section-intro"><span className="landing-kicker">DUAS PLATAFORMAS, UM FLUXO</span><h2>Conexões independentes.<br />Trabalho contínuo.</h2></div>
        <div className="platform-explainer"><article><Twitch /><h3>Twitch</h3><p>Leitura pública do chat por IRC e ações de envio ou moderação somente com as autorizações necessárias.</p></article><article><Youtube /><h3>YouTube</h3><p>Detecção oficial da transmissão ativa, reprodutor incorporado e chat integrado após sua autorização Google.</p></article></div>
      </section>

      <section className="landing-section steps-section" data-reveal>
        <div className="section-intro"><span className="landing-kicker">COMECE NO SEU RITMO</span><h2>Da conexão à moderação<br />em três passos.</h2></div>
        <ol className="steps-list"><li><span>01</span><div><h3>Conecte suas contas</h3><p>Autorize Twitch e YouTube separadamente. Você mantém o controle de cada conexão.</p></div></li><li><span>02</span><div><h3>Monte sua lista de canais</h3><p>Adicione endereços ou identificadores e escolha qual transmissão deseja acompanhar.</p></div></li><li><span>03</span><div><h3>Acompanhe e module</h3><p>Abra a área de moderação para ver o vídeo e agir no chat daquele canal.</p></div></li></ol>
      </section>

      <section className="landing-section security-section" id="seguranca" data-reveal>
        <div><span className="landing-kicker"><Eye size={15} /> PRIVACIDADE POR PADRÃO</span><h2>Seu workspace não é uma página pública.</h2><p>O acesso aos dados acontece somente depois da autenticação e da autorização no servidor. Conexões, mensagens e preferências permanecem vinculadas à sua conta.</p></div>
        <ul><li><LockKeyhole /> Autorização verificada em cada operação</li><li><ShieldCheck /> Credenciais mantidas fora do navegador</li><li><Check /> Nenhum dado de demonstração apresentado como real</li></ul>
      </section>

      <section className="landing-section showcase-section" id="telas" data-reveal>
        <div className="section-intro"><span className="landing-kicker">POR DENTRO DA CENTRAL</span><h2>Interface feita para acompanhar<br />o ritmo de uma live.</h2></div>
        <div className="showcase">
          <div className="showcase-frame">
            <div className="showcase-bar"><span>{current.title}</span><span>{slide + 1} / {slides.length}</span></div>
            {current.image ? <img src={current.image} alt={`Captura real da tela ${current.title} do MOD CENTER`} /> : <div className="capture-placeholder"><Radio size={30} /><strong>{current.title}</strong><span>Captura real será adicionada após a validação da tela.</span></div>}
          </div>
          <div className="showcase-info"><span className="landing-kicker">CAPTURAS REAIS</span><h3>{current.title}</h3><p>{current.description}</p><div className="carousel-controls"><Button variant="outline" size="icon" aria-label="Tela anterior" onClick={() => move(-1)}><ChevronLeft /></Button><div>{slides.map((item, index) => <button key={item.title} aria-label={`Mostrar ${item.title}`} aria-current={index === slide} onClick={() => setSlide(index)} />)}</div><Button variant="outline" size="icon" aria-label="Próxima tela" onClick={() => move(1)}><ChevronRight /></Button></div></div>
        </div>
      </section>

      <section className="landing-cta" data-reveal><span className="landing-kicker">SUA PRÓXIMA LIVE COMEÇA AQUI</span><h2>Menos abas. Mais presença<br />na sua comunidade.</h2><Button asChild size="lg"><Link to={user ? '/dashboard' : '/auth'}>{user ? 'Abrir MOD CENTER' : 'Acessar workspace'}<ArrowRight /></Link></Button></section>
    </main>

    <footer className="landing-footer"><Brand /><div><p>© 2026 Bob Lost Setup Pro. Todos os direitos reservados.</p><p>Twitch e YouTube são marcas de seus respectivos proprietários. O MOD CENTER não possui afiliação com essas plataformas.</p></div></footer>
  </div>;
}
