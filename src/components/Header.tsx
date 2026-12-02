import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, FileSpreadsheet, House, Building, Moon, Sun, Download, Settings, Truck, LogOut, Users, ChartNoAxesCombined, DatabaseBackup, Boxes } from 'lucide-react';
import { FresaMasterLogo } from './FresaMasterLogo';

interface HeaderProps {
  onOpenApiDocs: () => void;
  onGoHome: () => void;
  onPreviewProposal: () => void;
  onOpenBlingModal: () => void;
  hasItems: boolean;
  isApproved: boolean;
  isDarkMode?: boolean;
  onToggleDarkMode?: () => void;
  userEmail?: string;
  onSignOut?: () => void;
  onOpenProduction?: () => void;
  onOpenCustomers?: () => void;
  onOpenDashboard?: () => void;
  onOpenBackup?: () => void;
  onOpenInventory?: () => void;
  activeTab?: 'home' | 'proposal' | 'bling' | 'production' | 'customers' | 'dashboard' | 'inventory' | null;
}

export const Header: React.FC<HeaderProps> = ({
  onOpenApiDocs,
  onGoHome,
  onPreviewProposal,
  onOpenBlingModal,
  hasItems,
  isDarkMode = true,
  onToggleDarkMode,
  userEmail,
  onSignOut,
  onOpenProduction,
  onOpenCustomers,
  onOpenDashboard,
  onOpenBackup,
  onOpenInventory,
  activeTab = 'home',
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const sync = () => {
      const bottom = navRef.current?.getBoundingClientRect().bottom ?? 0;
      document.documentElement.style.setProperty('--fm-nav-h', `${Math.max(bottom, 0)}px`);
    };
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        menuRef.current?.querySelector<HTMLButtonElement>('#btn-open-settings')?.focus();
      }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const menuItem =
    'w-full flex items-center gap-3 px-3 py-3 text-sm font-semibold text-left rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer';

  const corner =
    'fm-hero-control inline-flex items-center justify-center w-11 h-11 rounded-lg transition cursor-pointer';
  const tab =
    'fm-nav-tab flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1 sm:px-3 py-2 text-[10px] sm:text-xs font-semibold rounded-xl transition cursor-pointer leading-tight border';
  const cls = (k: NonNullable<HeaderProps['activeTab']>) => `${tab} fm-nav-${k}`;

  return (
    <>
    <header className="fm-brand-header relative z-[90] bg-white dark:bg-slate-900">
      <div className="fm-container pt-4 pb-3 grid grid-cols-[2.75rem_1fr_2.75rem] items-center gap-2">
        <div className="flex justify-start">
          {onToggleDarkMode && (
            <button
              id="btn-toggle-dark-mode"
              type="button"
              onClick={onToggleDarkMode}
              title={isDarkMode ? 'Mudar para fundo claro' : 'Mudar para fundo escuro'}
              className={corner}
            >
              {isDarkMode ? <Moon className="w-4 h-4 text-amber-400" /> : <Sun className="w-4 h-4 text-amber-500" />}
            </button>
          )}
        </div>
        <div className="flex justify-center">
          <FresaMasterLogo size="xl" theme="dark" />
        </div>
        <div className="flex justify-end">
          <div className="relative" ref={menuRef}>
            <button
              id="btn-open-settings"
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-controls="settings-menu"
              aria-label="Abrir configurações"
              title="Configurações"
              className={corner}
            >
              <Settings className="w-5 h-5" />
            </button>

            {menuOpen && (
              <div id="settings-menu" className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-1rem)] p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl">
                <p className="px-3 py-2 text-sm font-bold text-slate-900 dark:text-slate-100">Configurações</p>
                {userEmail && (
                  <p className="px-3 py-2 text-[10px] text-slate-500 dark:text-slate-400 truncate border-b border-slate-100 dark:border-slate-800 mb-1">
                    {userEmail}
                  </p>
                )}
                {onOpenBackup && (
                  <button
                    id="btn-open-data-backup"
                    type="button"
                    onClick={() => {
                      onOpenBackup();
                      setMenuOpen(false);
                    }}
                    className={`${menuItem} bg-emerald-50 text-emerald-900 hover:bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-100 dark:hover:bg-emerald-900`}
                  >
                    <DatabaseBackup className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span><span className="block">Backup de clientes e orçamentos</span><span className="block text-xs font-normal">Baixar ou restaurar dados</span></span>
                  </button>
                )}
                <button
                  id="btn-open-api-docs"
                  type="button"
                  onClick={() => {
                    onOpenApiDocs();
                    setMenuOpen(false);
                  }}
                  className={menuItem}
                >
                  <KeyRound className="w-4 h-4 text-blue-500" />
                  <span>API</span>
                </button>
                <a
                  id="btn-download-project-zip"
                  href="/api/download-project-zip"
                  download="fresa-master-app.zip"
                  onClick={() => setMenuOpen(false)}
                  className={menuItem}
                  title="Baixar projeto completo em ZIP para abrir no VS Code e salvar no GitHub"
                >
                  <Download className="w-4 h-4 text-amber-500" />
                  <span>Backup do projeto (ZIP)</span>
                </a>
                {onSignOut && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onSignOut();
                    }}
                    className={`${menuItem} border-t border-slate-100 dark:border-slate-800 mt-1 rounded-t-none text-rose-600 dark:text-rose-400`}
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sair</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
      <nav ref={navRef} aria-label="Navegação principal" className="fm-brand-nav sticky top-0 z-[80] backdrop-blur border-y shadow-sm">
        <div className="fm-container fm-nav-links py-1.5 gap-1.5">
          <button id="btn-go-home" type="button" onClick={onGoHome} aria-pressed={activeTab === 'home'} title="Voltar ao início" className={cls('home')}>
            <House className="w-4 h-4" />
            <span>Início</span>
          </button>
          <button id="btn-preview-proposal" type="button" onClick={onPreviewProposal} aria-pressed={activeTab === 'proposal'} disabled={!hasItems} className={`${cls('proposal')} disabled:opacity-40 disabled:cursor-not-allowed`}>
            <FileSpreadsheet className="w-4 h-4" />
            <span>Proposta</span>
          </button>
          <button id="btn-open-bling-modal" type="button" onClick={onOpenBlingModal} aria-pressed={activeTab === 'bling'} className={cls('bling')}>
            <Building className="w-4 h-4" />
            <span>Bling</span>
          </button>
          <button id="btn-open-production" type="button" onClick={onOpenProduction} aria-pressed={activeTab === 'production'} title="Conectar e gerenciar envios da conta de produção do Melhor Envio" className={cls('production')}>
            <Truck className="w-4 h-4" />
            <span>Melhor Envio</span>
          </button>
          <button id="btn-open-customers" type="button" onClick={onOpenCustomers} aria-pressed={activeTab === 'customers'} className={cls('customers')}>
            <Users className="w-4 h-4" /><span>Clientes</span>
          </button>
          <button id="btn-open-dashboard" type="button" onClick={onOpenDashboard} aria-pressed={activeTab === 'dashboard'} className={cls('dashboard')}>
            <ChartNoAxesCombined className="w-4 h-4" /><span>Dashboard</span>
          </button>
          {onOpenInventory && <button id="btn-open-inventory" type="button" onClick={onOpenInventory} aria-pressed={activeTab === 'inventory'} className={cls('inventory')}>
            <Boxes className="w-4 h-4" /><span>Estoque</span>
          </button>}
        </div>
      </nav>

    </>
  );
};