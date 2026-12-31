import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  ClipboardList,
  Eye,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  getSSOSession,
  resolveMerchPermissions,
  returnToMainApp,
} from './utils/ssoAuth';
import { fetchAllSohEntries, fetchReferenceData } from './lib/merchData';
import { SohEntryPage } from './components/SohEntryPage';
import { AnalysisPage } from './components/AnalysisPage';
import { SmAssignmentsModal } from './components/SmAssignmentsModal';
import wmdLogo from './assets/wmd-logo.jpg';

export function App() {
  // Strictly require MainApp Portal SSO session (blocks direct/standalone visits)
  const [ssoSession] = useState(() => getSSOSession());
  const isAuthorized = Boolean(ssoSession && ssoSession.email);

  // Reference data from MerchHub Supabase
  const [refData, setRefData] = useState(null);
  const [loadingRef, setLoadingRef] = useState(true);
  const [refError, setRefError] = useState('');

  // SOH entries for Analysis page
  const [sohEntries, setSohEntries] = useState([]);
  const [loadingSoh, setLoadingSoh] = useState(false);
  const [sohLoadedOnce, setSohLoadedOnce] = useState(false);

  // Navigation (2 pages: 'entry' | 'analysis')
  const [activePage, setActivePage] = useState('entry');
  const [initialEntrySelection, setInitialEntrySelection] = useState(null);

  // Superadmin SM-access modal & SM view preview
  const [smModalOpen, setSmModalOpen] = useState(false);
  const [simulatedSmEmail, setSimulatedSmEmail] = useState('');

  useEffect(() => {
    if (!isAuthorized) {
      returnToMainApp(ssoSession?.portal_url, true);
    }
  }, [isAuthorized, ssoSession]);

  const loadReference = useCallback(async () => {
    setLoadingRef(true);
    setRefError('');
    try {
      const data = await fetchReferenceData();
      setRefData(data);
    } catch (err) {
      setRefError(err.message || 'Could not load MerchHub data.');
    } finally {
      setLoadingRef(false);
    }
  }, []);

  const loadAllSoh = useCallback(async () => {
    setLoadingSoh(true);
    try {
      const rows = await fetchAllSohEntries();
      setSohEntries(rows);
      setSohLoadedOnce(true);
    } catch (err) {
      console.error('Failed loading SOH analytics data:', err);
    } finally {
      setLoadingSoh(false);
    }
  }, []);

  useEffect(() => {
    if (isAuthorized) {
      loadReference();
    }
  }, [isAuthorized, loadReference]);

  // Resolve active user permissions (respecting optional Superadmin "Preview as SM")
  const realMerchUser = useMemo(() => {
    if (!refData || !ssoSession?.email) return null;
    const em = ssoSession.email.trim().toLowerCase();
    return refData.merchUsers.find((u) => u.email.toLowerCase() === em) || null;
  }, [refData, ssoSession]);

  const realPerms = useMemo(
    () => resolveMerchPermissions(ssoSession, realMerchUser),
    [ssoSession, realMerchUser]
  );

  const effectiveEmail = simulatedSmEmail || (ssoSession?.email || '').trim().toLowerCase();
  const effectiveUserRow = useMemo(() => {
    if (!refData) return null;
    return refData.merchUsers.find((u) => u.email.toLowerCase() === effectiveEmail) || null;
  }, [refData, effectiveEmail]);

  const effectivePerms = useMemo(() => {
    if (simulatedSmEmail) {
      return {
        merchRole: 'sm',
        roleDisplay: `SM Preview (${effectiveUserRow?.name || simulatedSmEmail})`,
        canViewAnalysis: false,
        canManageAssignments: false,
        isSmRestricted: true,
      };
    }
    return realPerms;
  }, [simulatedSmEmail, effectiveUserRow, realPerms]);

  // Enforce: SMs can ONLY ever see the SOH Entry page
  useEffect(() => {
    if (!effectivePerms.canViewAnalysis && activePage !== 'entry') {
      setActivePage('entry');
    }
  }, [effectivePerms.canViewAnalysis, activePage]);

  // Lazy-load full SOH dataset when an authorized analyst/admin opens Analysis
  useEffect(() => {
    if (activePage === 'analysis' && effectivePerms.canViewAnalysis && !sohLoadedOnce && !loadingSoh) {
      loadAllSoh();
    }
  }, [activePage, effectivePerms.canViewAnalysis, sohLoadedOnce, loadingSoh, loadAllSoh]);

  // Scope visible outlets for SM users strictly to their assigned outlets
  const visibleOutlets = useMemo(() => {
    if (!refData) return [];
    if (!effectivePerms.isSmRestricted) {
      return refData.outlets;
    }
    const assignedSet = new Set(
      refData.smAssignments
        .filter((a) => a.sm_email.toLowerCase() === effectiveEmail)
        .map((a) => a.outlet_id)
    );
    return refData.outlets.filter((o) => assignedSet.has(o.id));
  }, [refData, effectivePerms.isSmRestricted, effectiveEmail]);

  // Never render anything when accessed outside MainApp or without valid SSO
  if (!isAuthorized) {
    return null;
  }

  const handleReturnToHub = () => {
    returnToMainApp(ssoSession?.portal_url, false);
  };

  const handleInspectFromAnalysis = (outletId, recordedDate) => {
    setInitialEntrySelection({ outletId, recordedDate });
    setActivePage('entry');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const currentUserDisplay = simulatedSmEmail
    ? { email: effectiveEmail, name: effectiveUserRow?.name || effectiveEmail }
    : { email: ssoSession.email, name: ssoSession.name || ssoSession.email };

  return (
    <div className="mh-shell">
      {/* Top Navigation Bar */}
      <header className="mh-header">
        <div className="mh-header-inner">
          <div className="mh-brand">
            <img src={wmdLogo} alt="WMD Logo" className="mh-logo" />
            <div>
              <h1 className="mh-title">MerchHub</h1>
              <p className="mh-subtitle">Sales Merchandising &amp; SOH</p>
            </div>
          </div>

          {/* 2-Page Navigation (Analysis tab completely hidden for SM users!) */}
          <nav className="mh-nav" aria-label="MerchHub pages">
            <button
              type="button"
              className={`mh-nav-pill ${activePage === 'entry' ? 'is-active' : ''}`}
              onClick={() => setActivePage('entry')}
            >
              <ClipboardList size={15} />
              <span>SOH Entry</span>
            </button>

            {effectivePerms.canViewAnalysis && (
              <button
                type="button"
                className={`mh-nav-pill ${activePage === 'analysis' ? 'is-active' : ''}`}
                onClick={() => setActivePage('analysis')}
              >
                <BarChart3 size={15} />
                <span>Analysis</span>
              </button>
            )}
          </nav>

          <div className="mh-actions">
            <span className="mh-user-pill">
              <ShieldCheck size={14} />
              <span>{currentUserDisplay.name}</span>
              <em className="mh-role-dot">{effectivePerms.merchRole.toUpperCase()}</em>
            </span>
            <button
              type="button"
              onClick={handleReturnToHub}
              className="mh-hub-btn"
              title="Back to West Malayan Hub"
            >
              <ArrowLeft size={14} />
              <span>Hub</span>
            </button>
          </div>
        </div>
      </header>

      {/* SM Preview Mode Banner (only when Superadmin tests an SM account) */}
      {simulatedSmEmail && (
        <div className="mh-preview-banner">
          <Eye size={15} />
          <span>
            Previewing as SM <strong>{effectiveUserRow?.name || simulatedSmEmail}</strong> —
            Analysis page is hidden and dropdown is limited to {visibleOutlets.length} assigned
            outlets.
          </span>
          <button
            type="button"
            className="mh-preview-exit"
            onClick={() => setSimulatedSmEmail('')}
          >
            <X size={13} /> Exit Preview
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="mh-main">
        {loadingRef ? (
          <div className="mh-container">
            <div className="mh-loading-card">
              <div className="mh-spinner" />
              <p>Connecting to MerchHub workspace...</p>
            </div>
          </div>
        ) : refError ? (
          <div className="mh-container">
            <div className="mh-error-banner">
              <span>{refError}</span>
              <button type="button" className="mh-btn mh-btn-sm" onClick={loadReference}>
                Retry
              </button>
            </div>
          </div>
        ) : activePage === 'analysis' && effectivePerms.canViewAnalysis ? (
          <AnalysisPage
            sohEntries={sohEntries}
            loadingSoh={loadingSoh}
            customers={refData.customers}
            outletMap={refData.outletMap}
            productMap={refData.productMap}
            canManageAssignments={effectivePerms.canManageAssignments}
            onRefreshSoh={loadAllSoh}
            onInspectOutletDate={handleInspectFromAnalysis}
            onOpenSmModal={() => setSmModalOpen(true)}
          />
        ) : (
          <SohEntryPage
            outlets={visibleOutlets}
            customers={refData.customers}
            productMap={refData.productMap}
            currentUser={currentUserDisplay}
            isSmRestricted={effectivePerms.isSmRestricted}
            initialSelection={initialEntrySelection}
            onClearInitialSelection={() => setInitialEntrySelection(null)}
            onEntriesSaved={() => {
              if (sohLoadedOnce) loadAllSoh();
            }}
          />
        )}
      </main>

      {/* SM Assignment & Role Access Modal (Superadmin only) */}
      {refData && realPerms.canManageAssignments && (
        <SmAssignmentsModal
          open={smModalOpen}
          onClose={() => setSmModalOpen(false)}
          merchUsers={refData.merchUsers}
          smAssignments={refData.smAssignments}
          outlets={refData.outlets}
          customers={refData.customers}
          simulatedSmEmail={simulatedSmEmail}
          onSimulateSm={setSimulatedSmEmail}
          onDataUpdated={loadReference}
        />
      )}
    </div>
  );
}

export default App;
