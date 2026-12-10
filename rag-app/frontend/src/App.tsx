import React, { useCallback, useEffect, useState } from 'react';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import './App.css';
import { LandingPage } from './components/LandingPage';
import { SearchWorkspace } from './components/SearchWorkspace';
import { API_BASE_URL, DocumentItem, HealthStatus } from './types';

type ActiveView = 'landing' | 'workspace';

function resolveInitialView(): ActiveView {
  const hash = window.location.hash.toLowerCase();
  return hash === '#workspace' || hash === '#search' ? 'workspace' : 'landing';
}

function App() {
  const [view, setView] = useState<ActiveView>(resolveInitialView);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [backendOffline, setBackendOffline] = useState(false);

  const fetchStatusAndDocs = useCallback(async () => {
    try {
      const [healthRes, docsRes] = await Promise.all([
        fetch(`${API_BASE_URL}/health`),
        fetch(`${API_BASE_URL}/documents`),
      ]);

      if (healthRes.ok) {
        const healthData: HealthStatus = await healthRes.json();
        setHealth(healthData);
        setBackendOffline(false);
      } else {
        setBackendOffline(true);
      }

      if (docsRes.ok) {
        const docsData = await docsRes.json();
        setDocuments(docsData.documents || []);
      }
    } catch {
      setBackendOffline(true);
    }
  }, []);

  useEffect(() => {
    fetchStatusAndDocs();
  }, [fetchStatusAndDocs]);

  useEffect(() => {
    const onHashChange = () => {
      setView(resolveInitialView());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigateTo = (nextView: ActiveView) => {
    setView(nextView);
    if (nextView === 'workspace') {
      window.location.hash = 'workspace';
      fetchStatusAndDocs();
    } else {
      window.location.hash = 'top';
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <>
      {view === 'landing' ? (
        <LandingPage
          health={health}
          pdfCount={documents.length}
          onEnterWorkspace={() => navigateTo('workspace')}
        />
      ) : (
        <SearchWorkspace
          health={health}
          documents={documents}
          backendOffline={backendOffline}
          onRefreshStatus={fetchStatusAndDocs}
          onBackToLanding={() => navigateTo('landing')}
        />
      )}
      <ToastContainer position="bottom-right" />
    </>
  );
}

export default App;
