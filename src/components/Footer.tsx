import React, { useState, useEffect } from 'react';
import { ShieldCheck, Building2, PhoneCall, Clock } from 'lucide-react';
import { Sponsor } from '../types';
import { RioFundo } from './RioFundo';
import { fetchSponsorsPublic } from '../lib/supabase';
import { getBrasiliaDateString, getBrasiliaTimeString } from '../lib/dateUtils';
import { useSiteSettings } from '../context/SiteSettingsContext';
import { LegalPopup, readTermsAccepted, writeTermsAccepted } from './LegalPopup';
import { LEGAL_UPDATED_AT, PrivacyContent, TermsContent } from '../data/legalContent';

const LOGO_SLOTS = 20;

interface FooterProps {
  className?: string;
  fundoDoRio?: boolean; // desenho do fundo do rio (pedras e plantas) acima das empresas parceiras
}

export const Footer: React.FC<FooterProps> = ({ className = '', fundoDoRio = false }) => {
  const [sponsors, setSponsors] = useState<Sponsor[]>([]);
  const [legalOpen, setLegalOpen] = useState<'termos' | 'privacidade' | null>(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  useEffect(() => setTermsAccepted(readTermsAccepted()), []);
  const acceptTerms = () => {
    writeTermsAccepted();
    setTermsAccepted(true);
  };
  const { settings } = useSiteSettings();
  const loadSponsors = async () => {
    try {
      const data = await fetchSponsorsPublic(); // Only active sponsors
      setSponsors(data);
    } catch (err) {
      console.error('Error fetching sponsors:', err);
    }
  };

  useEffect(() => {
    loadSponsors();

    const handleSponsorsUpdate = () => {
      loadSponsors();
    };

    window.addEventListener('sponsors_updated', handleSponsorsUpdate);
    return () => {
      window.removeEventListener('sponsors_updated', handleSponsorsUpdate);
    };
  }, []);

  // Format live timestamp in Horário de Brasília
  const formattedDate = getBrasiliaDateString();
  const formattedTime = getBrasiliaTimeString();
  const year = new Date().getFullYear();

  // Somente patrocinadores ativos reais (com logo ou nome)
  const activeSponsors = sponsors.filter(s => s.active && (s.logo_url || s.name));

  // Grade fixa: 20 espaços; os sem parceiro ativo mostram "Logo"
  const slotCount = Math.max(LOGO_SLOTS, activeSponsors.length);
  const slots: (Sponsor | null)[] = Array.from({ length: slotCount }, (_, i) => activeSponsors[i] || null);

  const renderSlot = (sponsor: Sponsor | null, idx: number) => {
    const key = `${sponsor?.id || 'slot'}-${idx}`;
    const boxClass = 'aspect-square w-full mx-auto rounded-[10px] border border-[var(--hm-line)] flex items-center justify-center overflow-hidden';

    if (sponsor && sponsor.logo_url) {
      const content = (
        <div className={`${boxClass} bg-white p-1.5 sm:p-2`}>
          <img
            src={sponsor.logo_url}
            alt={sponsor.name || `Patrocinador ${idx + 1}`}
            className="max-w-full max-h-full object-contain"
          />
        </div>
      );
      return (
        <div key={key} className="min-w-0" title={sponsor.name}>
          {sponsor.website ? (
            <a
              href={sponsor.website.startsWith('http') ? sponsor.website : `https://${sponsor.website}`}
              target="_blank"
              rel="noopener noreferrer"
              className="block rounded-[10px] focus:outline-none focus:ring-2 focus:ring-[#7CC3E6]"
            >
              {content}
            </a>
          ) : content}
        </div>
      );
    }

    return (
      <div key={key} className="min-w-0">
        <div className={`${boxClass} bg-[var(--hm-a)] select-none`}>
          <span className={`text-[9px] sm:text-[10px] font-bold tracking-[0.04em] text-[var(--hm-muted)] text-center px-1 leading-tight ${sponsor?.name ? 'uppercase' : ''}`}>
            {sponsor?.name ? sponsor.name.substring(0, 10) : 'Logo'}
          </span>
        </div>
      </div>
    );
  };

  const iconBox = 'shrink-0 w-[34px] h-[34px] rounded-lg flex items-center justify-center bg-[var(--hm-chip)] border border-[var(--hm-line)] text-[var(--hm-accent)]';

  return (
    <footer className={`relative bg-[var(--hm-b)] text-[var(--hm-text)] pt-11 pb-7 ${fundoDoRio ? 'lg:pb-[150px]' : ''} px-5 sm:pr-9 sm:pl-[clamp(24px,5vw,86px)] transition-colors font-[family-name:Figtree,system-ui,sans-serif] ${className}`}>
      {fundoDoRio && <RioFundo />}
      <div className="max-w-[1600px] mx-auto flex flex-col gap-8 min-w-0">

        {/* 1. MENSAGEM DE AGRADECIMENTO E APRESENTAÇÃO INSTITUCIONAL (TOPO DO RODAPÉ) */}
        <div className="px-[22px] py-[18px] rounded-[10px] bg-[var(--hm-a)] border border-[var(--hm-line)] text-[13px] leading-[1.6] text-[var(--hm-soft)] text-center">
          <p className="m-0 max-w-[1100px] mx-auto text-[14px] sm:text-[15px]">
            Este projeto não comercializa espaços publicitários. As empresas apresentadas abaixo são apoiadoras que, de forma voluntária, realizaram contribuições para viabilizar o desenvolvimento e a continuidade desta iniciativa. Nosso agradecimento a todas que acreditam na importância da pesquisa, da informação e da proteção da nossa região.
          </p>
        </div>

        {/* 2. EMPRESAS PARCEIRAS (GRADE FIXA) */}
        {slots.length > 0 && (
          <div className="flex flex-col gap-[18px] min-w-0">
            <div className="flex items-center gap-4">
              <span className="flex-1 h-px bg-[var(--hm-line)]" />
              <h3 className="text-xs font-extrabold tracking-[0.1em] whitespace-nowrap">EMPRESAS PARCEIRAS DO PROJETO</h3>
              <span className="flex-1 h-px bg-[var(--hm-line)]" />
            </div>

            <div className="grid grid-cols-4 sm:grid-cols-5 lg:grid-cols-10 gap-2 sm:gap-3 w-full">
              {slots.map((s, i) => renderSlot(s, i))}
            </div>
          </div>
        )}

        {/* 3. INFORMAÇÕES INSTITUCIONAIS (ABAIXO DOS PATROCINADORES) */}
        <div className="pt-8 border-t border-[var(--hm-line)]">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">

            {/* COL 1: SITE OFICIAL DE MONITORAMENTO */}
            <div className="flex items-start gap-3.5">
              <div className={iconBox}>
                <ShieldCheck className="w-[17px] h-[17px]" />
              </div>
              <div>
                <h4 className="text-[13px] font-extrabold uppercase tracking-[0.06em] mb-1">
                  {settings.site_name || 'SITE OFICIAL DE MONITORAMENTO'}
                </h4>
                <p className="text-xs leading-snug">
                  {settings.site_subtitle || 'Plataforma de Monitoramento Hidrológico'}
                </p>
                <p className="text-xs text-[var(--hm-accent)] mt-0.5">
                  {settings.site_description || 'Vale do Taquari - RS'}
                </p>
              </div>
            </div>

            {/* COL 2: FONTES OFICIAIS */}
            <div className="flex items-start gap-3.5">
              <div className={iconBox}>
                <Building2 className="w-[17px] h-[17px]" />
              </div>
              <div>
                <h4 className="text-[13px] font-extrabold uppercase tracking-[0.06em] mb-1">
                  FONTES OFICIAIS
                </h4>
                <p className="text-xs leading-[1.6] text-[var(--hm-soft)]">
                  Defesa Civil Estadual, Prefeituras Municipais, Rede de Sensores Automáticos do CPRM/ANA | SGB Bacia Rio Taquari.
                </p>
              </div>
            </div>

            {/* COL 3: ÚLTIMA ATUALIZAÇÃO */}
            <div className="flex items-start gap-3.5">
              <div className={iconBox}>
                <Clock className="w-[17px] h-[17px]" />
              </div>
              <div>
                <h4 className="text-[13px] font-extrabold uppercase tracking-[0.06em] mb-1">
                  ÚLTIMA ATUALIZAÇÃO
                </h4>
                <p className="text-xs font-mono font-semibold">
                  {formattedDate} - {formattedTime}
                </p>
                <p className="text-xs text-[var(--hm-accent)] mt-0.5">
                  Sistema PWA • Monitoramento Contínuo
                </p>
              </div>
            </div>

          </div>

          {/* EM CASO DE EMERGÊNCIA LIGUE: faixa de rodapé, centralizada */}
          <div className="mt-7 pt-6 border-t border-[var(--hm-line)] flex flex-col items-center text-center gap-1.5">
            <div className="flex items-center gap-2 text-[var(--hm-accent)]">
              <PhoneCall className="w-[15px] h-[15px]" />
              <h4 className="text-[12px] font-extrabold uppercase tracking-[0.06em] text-[var(--hm-text)]">
                Em caso de emergência ligue
              </h4>
            </div>
            <p className="text-[13px] font-extrabold text-[var(--hm-warn)] flex items-center gap-1.5 whitespace-nowrap">
              <span>Defesa Civil 199</span>
              <span>•</span>
              <span>Bombeiros 193</span>
            </p>
          </div>
        </div>

        {/* 4. RODAPÉ INFERIOR */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[var(--hm-muted)] pt-[18px] border-t border-[var(--hm-line)]">
          <p>© {year} {settings.site_name || 'Sistema de Monitoramento Hidrológico'}. Todos os direitos reservados.</p>
          <div className="flex items-center gap-3.5">
            <button type="button" onClick={() => setLegalOpen('termos')} className="text-[var(--hm-soft)] hover:text-[var(--hm-text)] hover:underline transition-colors cursor-pointer">Termos de Uso</button>
            <span>•</span>
            <button type="button" onClick={() => setLegalOpen('privacidade')} className="text-[var(--hm-soft)] hover:text-[var(--hm-text)] hover:underline transition-colors cursor-pointer">Privacidade</button>
            <span>•</span>
            <a href="#contato" className="text-[var(--hm-soft)] hover:text-[var(--hm-text)] hover:underline transition-colors">Imprensa</a>
          </div>
        </div>

      </div>

      <LegalPopup
        open={legalOpen === 'termos'}
        onClose={() => setLegalOpen(null)}
        title="Termos de Uso"
        updatedAt={LEGAL_UPDATED_AT}
        requireAccept
        accepted={termsAccepted}
        onAccept={acceptTerms}
      >
        <TermsContent />
      </LegalPopup>

      <LegalPopup open={legalOpen === 'privacidade'} onClose={() => setLegalOpen(null)} title="Política de Privacidade" updatedAt={LEGAL_UPDATED_AT}>
        <PrivacyContent />
      </LegalPopup>
    </footer>
  );
};
