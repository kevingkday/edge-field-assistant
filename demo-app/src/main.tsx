import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { FaqPage } from './components/FaqPage';
import { LandingPage } from './components/LandingPage';
import { PrivacyPage } from './components/PrivacyPage';
import { TermsPage } from './components/TermsPage';
import './index.css';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        reg.update().catch(() => {});
      })
      .catch(() => {});
  });
}

function getTitleForPath(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/faq') return 'FAQ — How TwinRover Works • Ocean Falls';
  if (clean === '/privacy') return 'Privacy Policy — TwinRover • Ocean Falls';
  if (clean === '/terms') return 'Terms of Service — TwinRover • Ocean Falls';
  if (clean === '/app' || clean.startsWith('/app/')) {
    return 'Edge Sandbox — TwinRover • Powered by Ocean Falls';
  }
  return 'TwinRover — Sovereign Edge Field Assistant • Powered by Ocean Falls';
}

function RootRouter() {
  const [routeKey, setRouteKey] = useState(
    () => window.location.pathname + window.location.search
  );

  useEffect(() => {
    const onPopState = () => {
      setRouteKey(window.location.pathname + window.location.search);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const pathname = routeKey.split('?')[0];
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';

  useEffect(() => {
    document.title = getTitleForPath(normalizedPath);
  }, [normalizedPath]);

  const navigate = (to: string) => {
    if (window.location.pathname + window.location.search === to) return;
    window.history.pushState({}, '', to);
    setRouteKey(to);
    window.scrollTo(0, 0);
  };

  if (normalizedPath === '/app' || normalizedPath.startsWith('/app/')) {
    return <App onNavigateHome={() => navigate('/')} onNavigate={navigate} />;
  }

  if (normalizedPath === '/faq') {
    return <FaqPage onNavigate={navigate} />;
  }

  if (normalizedPath === '/privacy') {
    return <PrivacyPage onNavigate={navigate} />;
  }

  if (normalizedPath === '/terms') {
    return <TermsPage onNavigate={navigate} />;
  }

  return <LandingPage onNavigateApp={navigate} />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootRouter />
  </React.StrictMode>
);
