import React, { useEffect, useState } from 'react';
import { ArrowRight, ExternalLink, Moon, ShieldCheck, Sun } from 'lucide-react';

export const LANDING_THEME_STORAGE_KEY = 'twinrover_landing_theme_v1';

interface SiteLayoutProps {
  activePath: '/faq' | '/privacy' | '/terms';
  onNavigate: (path: string) => void;
  children: React.ReactNode;
}

export const SiteLayout: React.FC<SiteLayoutProps> = ({ activePath, onNavigate, children }) => {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = localStorage.getItem(LANDING_THEME_STORAGE_KEY);
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(LANDING_THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <div className={`landing-root ${theme === 'light' ? 'theme-light' : ''}`}>
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <div className="landing-brand">
            <a
              href="/"
              className="landing-brand-home"
              aria-label="TwinRover Home"
              onClick={(e) => handleLinkClick(e, '/')}
            >
              <span className="brand-badge">
                <ShieldCheck size={18} />
              </span>
              <span className="landing-brand-text">
                <strong>TwinRover</strong>
              </span>
            </a>
            <span className="landing-brand-by">
              by{' '}
              <a
                href="https://www.oceanfalls.com"
                target="_blank"
                rel="noopener noreferrer"
                className="landing-brand-of-link"
              >
                Ocean Falls
              </a>
            </span>
          </div>

          <nav className="landing-nav-links" aria-label="Primary navigation">
            <a href="/" onClick={(e) => handleLinkClick(e, '/')}>
              Overview
            </a>
            <a
              href="/faq"
              className={activePath === '/faq' ? 'is-active' : undefined}
              onClick={(e) => handleLinkClick(e, '/faq')}
            >
              FAQ
            </a>
            <a
              href="/privacy"
              className={activePath === '/privacy' ? 'is-active' : undefined}
              onClick={(e) => handleLinkClick(e, '/privacy')}
            >
              Privacy
            </a>
            <a
              href="/terms"
              className={activePath === '/terms' ? 'is-active' : undefined}
              onClick={(e) => handleLinkClick(e, '/terms')}
            >
              Terms
            </a>
            <a
              href="https://www.oceanfalls.com/security-brief.html"
              target="_blank"
              rel="noreferrer"
              className="landing-external-link"
            >
              Security Brief <ExternalLink size={12} />
            </a>
          </nav>

          <div className="landing-nav-actions">
            <button
              type="button"
              className="landing-theme-toggle"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>

            <a
              href="/app"
              className="landing-btn landing-btn-primary"
              onClick={(e) => handleLinkClick(e, '/app')}
            >
              Try It Now — Free <ArrowRight size={14} />
            </a>
          </div>
        </div>
      </header>

      <main className="doc-main">{children}</main>

      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <span>
            &copy; {new Date().getFullYear()}{' '}
            <a href="https://www.oceanfalls.com" target="_blank" rel="noopener noreferrer">
              <strong>Ocean Falls Technology Corp.</strong>
            </a>{' '}
            • Sovereign Edge AI • British Columbia, Canada
          </span>
          <div className="landing-footer-links">
            <a href="/" onClick={(e) => handleLinkClick(e, '/')}>
              Home
            </a>
            <a href="/app" onClick={(e) => handleLinkClick(e, '/app')}>
              Edge Sandbox
            </a>
            <a href="/faq" onClick={(e) => handleLinkClick(e, '/faq')}>
              FAQ
            </a>
            <a href="/privacy" onClick={(e) => handleLinkClick(e, '/privacy')}>
              Privacy
            </a>
            <a href="/terms" onClick={(e) => handleLinkClick(e, '/terms')}>
              Terms
            </a>
            <a
              href="https://www.oceanfalls.com/security-brief.html"
              target="_blank"
              rel="noreferrer"
            >
              Security Brief
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
