import React, { useCallback, useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleAuthProvider } from './lib/firebase';
import {
  ensureUserProfile,
  listAllUsersAdmin,
  listUserReviews,
  listUserRuns,
  listUserScenarios,
  saveReviewToFirestore,
  saveRunToFirestore,
  saveScenarioToFirestore,
  updateUserRoleAdmin,
  type StoredReview,
  type StoredRun,
  type StoredScenario,
  type StoredUserProfile,
} from './lib/firestoreStore';
import {
  DEFAULT_FIXTURE_JOBS,
  DEFAULT_SERVICE_REQUIREMENTS,
  createPresetResources,
} from './engine/fixtures';
import type {
  AlternativeKey,
  DurationMode,
  JobSpec,
  MlEvaluationResult,
  PresetKey,
  ResourceConfig,
  ScenarioComparisonResult,
  ServiceRequirements,
  UserRole,
} from './types/powerflex';
import { OverviewView } from './components/OverviewView';
import { ScheduleView } from './components/ScheduleView';
import { ChartsView } from './components/ChartsView';
import { JobsCsvView } from './components/JobsCsvView';
import { AiEstimatorView } from './components/AiEstimatorView';
import { ReviewAuditView } from './components/ReviewAuditView';

type ActiveTab = 'overview' | 'schedule' | 'charts' | 'jobs' | 'ai' | 'review';
type ThemeMode = 'light' | 'dark';

const NAV_CATEGORIES: { id: ActiveTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'charts', label: 'Charts' },
  { id: 'jobs', label: 'Jobs & CSV' },
  { id: 'ai', label: 'AI Estimator' },
  { id: 'review', label: 'Review' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('powerflex-theme');
      if (saved === 'dark' || saved === 'light') return saved;
    }
    return 'light';
  });

  const [presetKey, setPresetKey] = useState<PresetKey>('B');
  const [jobs, setJobs] = useState<JobSpec[]>(DEFAULT_FIXTURE_JOBS);
  const [resources, setResources] = useState<ResourceConfig>(() => createPresetResources('B'));
  const [serviceReq, setServiceReq] = useState<ServiceRequirements>(DEFAULT_SERVICE_REQUIREMENTS);
  const [durationMode, setDurationMode] = useState<DurationMode>('nominal');
  const [selectedAlternative, setSelectedAlternative] = useState<AlternativeKey>('cost');

  const [comparison, setComparison] = useState<ScenarioComparisonResult | null>(null);
  const [mlEvaluation, setMlEvaluation] = useState<MlEvaluationResult | null>(null);
  const [isLoadingBoot, setIsLoadingBoot] = useState(true);
  const [isRunning, setIsRunning] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<UserRole | 'guest'>('guest');
  const [savedScenarios, setSavedScenarios] = useState<StoredScenario[]>([]);
  const [savedRuns, setSavedRuns] = useState<StoredRun[]>([]);
  const [savedReviews, setSavedReviews] = useState<StoredReview[]>([]);
  const [adminUsers, setAdminUsers] = useState<StoredUserProfile[]>([]);
  const [lastSavedRunId, setLastSavedRunId] = useState<string | null>(null);

  const isDark = theme === 'dark';

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    window.localStorage.setItem('powerflex-theme', theme);
  }, [isDark, theme]);

  const loadUserWorkspace = useCallback(async (user: User, role: UserRole) => {
    try {
      const [scenarios, runs, reviews] = await Promise.all([
        listUserScenarios(user.uid),
        listUserRuns(user.uid),
        listUserReviews(user.uid),
      ]);
      setSavedScenarios(scenarios);
      setSavedRuns(runs);
      setSavedReviews(reviews);
      if (runs.length > 0) setLastSavedRunId(runs[0].id);
      if (role === 'administrator') {
        const users = await listAllUsersAdmin();
        setAdminUsers(users);
      }
    } catch (err) {
      console.error('Failed to load Firestore workspace:', err);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setIdToken(null);
        setUserRole('guest');
        setSavedScenarios([]);
        setSavedRuns([]);
        setSavedReviews([]);
        setAdminUsers([]);
        return;
      }
      try {
        const token = await user.getIdToken();
        setIdToken(token);
        const profile = await ensureUserProfile(user);
        setUserRole(profile.role);
        await loadUserWorkspace(user, profile.role);
      } catch (err) {
        console.error('Auth profile sync error:', err);
      }
    });
    return () => unsub();
  }, [loadUserWorkspace]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const resp = await fetch('/api/bootstrap');
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        if (!active) return;
        setJobs(data.defaultJobs);
        setServiceReq(data.defaultServiceReq);
        setMlEvaluation(data.mlEvaluation);
        setComparison(data.initialComparison);
      } catch {
        if (active) {
          setBannerMessage({
            type: 'error',
            text: 'Unable to reach PowerFlex backend API. Check server status.',
          });
        }
      } finally {
        if (active) setIsLoadingBoot(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const runScenarioOptimization = useCallback(
    async (override?: {
      presetKey?: PresetKey;
      jobs?: JobSpec[];
      resources?: ResourceConfig;
      serviceReq?: ServiceRequirements;
      durationMode?: DurationMode;
    }) => {
      const nextPreset = override?.presetKey ?? presetKey;
      const nextJobs = override?.jobs ?? jobs;
      const nextRes = override?.resources ?? resources;
      const nextSvc = override?.serviceReq ?? serviceReq;
      const nextDur = override?.durationMode ?? durationMode;

      const scenarioName =
        nextPreset === 'A'
          ? 'Scenario A: Normal Supply (16 kW Grid)'
          : nextPreset === 'B'
            ? 'Scenario B: Restricted Supply (8 kW 10:00–14:00)'
            : nextPreset === 'C'
              ? 'Scenario C: Restricted + Solar & Generator'
              : 'Custom Factory Scenario';

      setIsRunning(true);
      setBannerMessage(null);
      try {
        const resp = await fetch('/api/scenarios/compare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scenarioName,
            presetKey: nextPreset,
            jobs: nextJobs,
            resources: nextRes,
            serviceReq: nextSvc,
            durationMode: nextDur,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          setBannerMessage({ type: 'error', text: data.error || 'Optimization failed.' });
          return;
        }
        setComparison(data);
      } catch {
        setBannerMessage({ type: 'error', text: 'Network error during optimization.' });
      } finally {
        setIsRunning(false);
      }
    },
    [presetKey, jobs, resources, serviceReq, durationMode]
  );

  const handleSelectPreset = (nextPreset: PresetKey) => {
    const nextRes = createPresetResources(nextPreset, {
      batteryEnabled: resources.batteryEnabled,
      gridBudgetKwh: resources.gridBudgetKwh,
    });
    setPresetKey(nextPreset);
    setResources(nextRes);
    if (nextPreset === 'A') setSelectedAlternative('reference');
    else if (selectedAlternative === 'reference') setSelectedAlternative('cost');
    void runScenarioOptimization({ presetKey: nextPreset, resources: nextRes });
  };

  const handleUpdateResources = (nextRes: ResourceConfig) => {
    setResources(nextRes);
    void runScenarioOptimization({ resources: nextRes });
  };

  const handleUpdateServiceReq = (nextSvc: ServiceRequirements) => {
    setServiceReq(nextSvc);
    void runScenarioOptimization({ serviceReq: nextSvc });
  };

  const handleChangeDurationMode = (nextMode: DurationMode) => {
    setDurationMode(nextMode);
    void runScenarioOptimization({ durationMode: nextMode });
  };

  const handleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      setBannerMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Google Sign-In was cancelled or failed.',
      });
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const canPersist = Boolean(firebaseUser && (userRole === 'administrator' || userRole === 'planner'));
  const canEditWorkspace = userRole !== 'reviewer';

  const handleSaveSnapshot = async () => {
    if (!firebaseUser || !comparison) return;
    if (!canPersist) {
      setBannerMessage({
        type: 'error',
        text: 'Access denied: read-only reviewer role cannot save scenarios or runs.',
      });
      return;
    }
    try {
      const scenarioId = `sc-${Date.now()}`;
      const runId = `run-${Date.now()}`;
      await saveScenarioToFirestore({
        id: scenarioId,
        ownerId: firebaseUser.uid,
        name: comparison.scenarioName,
        presetKey,
        batteryEnabled: resources.batteryEnabled,
        gridBudgetKwh: resources.gridBudgetKwh,
        gridCapMultiplier: 1,
        serviceReq,
        jobs,
      });
      await saveRunToFirestore({
        runId,
        scenarioId,
        ownerId: firebaseUser.uid,
        comparison,
      });
      setLastSavedRunId(runId);
      setBannerMessage({ type: 'info', text: 'Scenario snapshot and optimization run saved.' });
      await loadUserWorkspace(firebaseUser, userRole as UserRole);
    } catch (err) {
      setBannerMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save snapshot.',
      });
    }
  };

  const handleExportCsv = async () => {
    if (!comparison) return;
    try {
      const resp = await fetch('/api/export/csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(comparison),
      });
      if (!resp.ok) throw new Error('Export failed');
      const csv = await resp.text();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `powerflex_scenario_${presetKey.toLowerCase()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setBannerMessage({ type: 'error', text: 'Failed to export comparison CSV.' });
    }
  };

  const handleSubmitReview = async (params: {
    selectedAlternative: Exclude<AlternativeKey, 'reference'>;
    decision: 'approved' | 'rejected';
    rationale: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    if (!firebaseUser || !comparison) {
      return { ok: false, error: 'Sign in required to persist review decisions.' };
    }
    try {
      let runIdToLink = lastSavedRunId;
      if (!runIdToLink) {
        const scenarioId = `sc-${Date.now()}`;
        runIdToLink = `run-${Date.now()}`;
        await saveScenarioToFirestore({
          id: scenarioId,
          ownerId: firebaseUser.uid,
          name: comparison.scenarioName,
          presetKey,
          batteryEnabled: resources.batteryEnabled,
          gridBudgetKwh: resources.gridBudgetKwh,
          gridCapMultiplier: 1,
          serviceReq,
          jobs,
        });
        await saveRunToFirestore({
          runId: runIdToLink,
          scenarioId,
          ownerId: firebaseUser.uid,
          comparison,
        });
        setLastSavedRunId(runIdToLink);
      }

      const reviewId = `rev-${Date.now()}`;
      await saveReviewToFirestore({
        reviewId,
        runId: runIdToLink,
        ownerId: firebaseUser.uid,
        reviewerEmail: firebaseUser.email ?? 'unknown@example.com',
        selectedAlternative: params.selectedAlternative,
        decision: params.decision,
        rationale: params.rationale,
      });
      await loadUserWorkspace(firebaseUser, userRole as UserRole);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to save review.' };
    }
  };

  const handleReloadScenario = (sc: StoredScenario) => {
    const nextRes = createPresetResources(sc.presetKey, {
      batteryEnabled: sc.batteryEnabled,
      gridBudgetKwh: sc.gridBudgetKwh,
      gridCapMultiplier: sc.gridCapMultiplier,
    });
    const nextSvc: ServiceRequirements = {
      mandatoryJobIds: sc.mandatoryJobIds,
      minCompletedJobs: sc.minCompletedJobs,
    };
    setPresetKey(sc.presetKey);
    setJobs(sc.jobs);
    setResources(nextRes);
    setServiceReq(nextSvc);
    setActiveTab('overview');
    void runScenarioOptimization({
      presetKey: sc.presetKey,
      jobs: sc.jobs,
      resources: nextRes,
      serviceReq: nextSvc,
    });
  };

  const handleUpdateUserRole = async (uid: string, nextRole: UserRole) => {
    await updateUserRoleAdmin(uid, nextRole);
    if (firebaseUser) {
      await loadUserWorkspace(firebaseUser, 'administrator');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090d16] text-slate-900 dark:text-slate-100 flex flex-col transition-colors">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-6 py-3.5">
        <div className="max-w-[1380px] mx-auto flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('overview');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            PowerFlex
          </a>

          {/* Zone 2: Clean category navigation */}
          <nav aria-label="Primary sections" className="hidden md:flex items-center gap-6 text-sm font-medium">
            {NAV_CATEGORIES.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'border-indigo-600 dark:border-indigo-400 text-indigo-600 dark:text-indigo-400 font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Theme Toggle + Auth Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDark ? 'Switch to White (Light) Mode' : 'Switch to Dark Mode'}
              className="btn-3d-secondary inline-flex items-center justify-center p-2 rounded-lg shrink-0"
            >
              {isDark ? (
                <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4 text-slate-700" aria-hidden="true" />
              )}
            </button>

            {firebaseUser ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="btn-3d-secondary px-4 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
              >
                Sign Out
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="btn-3d-primary px-4 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Navigation Strip (visible only < md) */}
      <nav
        aria-label="Mobile sections"
        className="md:hidden bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium"
      >
        {NAV_CATEGORIES.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`py-1 border-b-2 whitespace-nowrap shrink-0 ${
              activeTab === tab.id
                ? 'border-indigo-600 dark:border-indigo-400 text-indigo-600 dark:text-indigo-400 font-semibold'
                : 'border-transparent text-slate-600 dark:text-slate-400'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Main Content */}
      <main className="flex-1 max-w-[1380px] w-full mx-auto px-4 sm:px-6 py-6 space-y-5">
        {bannerMessage && (
          <div
            role={bannerMessage.type === 'error' ? 'alert' : 'status'}
            className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-4 ${
              bannerMessage.type === 'error'
                ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
            }`}
          >
            <span>{bannerMessage.text}</span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              className="font-semibold underline whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}

        {isLoadingBoot || !comparison || !mlEvaluation ? (
          <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-sm text-slate-600 dark:text-slate-300">
            Initializing PowerFlex optimization solver and training synthetic Random Forest duration model...
          </div>
        ) : (
          <>
            {activeTab === 'overview' && (
              <OverviewView
                comparison={comparison}
                presetKey={presetKey}
                resources={resources}
                serviceReq={serviceReq}
                durationMode={durationMode}
                selectedAlternative={selectedAlternative}
                isRunning={isRunning}
                canPersist={canPersist}
                onSelectPreset={handleSelectPreset}
                onUpdateResources={handleUpdateResources}
                onUpdateServiceReq={handleUpdateServiceReq}
                onChangeDurationMode={handleChangeDurationMode}
                onSelectAlternative={setSelectedAlternative}
                onRunOptimization={() => void runScenarioOptimization()}
                onSaveSnapshot={() => void handleSaveSnapshot()}
                onExportCsv={() => void handleExportCsv()}
                onNavigate={(tab) => setActiveTab(tab)}
              />
            )}

            {activeTab === 'schedule' && (
              <ScheduleView
                comparison={comparison}
                resources={resources}
                selectedAlternative={selectedAlternative}
                onSelectAlternative={setSelectedAlternative}
              />
            )}

            {activeTab === 'charts' && (
              <ChartsView
                comparison={comparison}
                resources={resources}
                selectedAlternative={selectedAlternative}
                isDark={isDark}
                onSelectAlternative={setSelectedAlternative}
                onToggleBattery={() =>
                  handleUpdateResources({
                    ...resources,
                    batteryEnabled: !resources.batteryEnabled,
                  })
                }
              />
            )}

            {activeTab === 'jobs' && (
              <JobsCsvView
                jobs={jobs}
                serviceReq={serviceReq}
                canEdit={canEditWorkspace}
                onUpdateJobs={setJobs}
                onUpdateServiceReq={setServiceReq}
                onApplyAndRun={() => {
                  setActiveTab('overview');
                  void runScenarioOptimization();
                }}
              />
            )}

            {activeTab === 'ai' && (
              <AiEstimatorView
                jobs={jobs}
                mlEvaluation={mlEvaluation}
                durationEstimates={comparison.durationEstimates}
                durationMode={durationMode}
                canEdit={canEditWorkspace}
                isDark={isDark}
                onUpdateJobs={setJobs}
                onApplyBufferedAndRun={() => {
                  setDurationMode('ai_buffered');
                  setActiveTab('overview');
                  void runScenarioOptimization({ durationMode: 'ai_buffered' });
                }}
              />
            )}

            {activeTab === 'review' && (
              <ReviewAuditView
                comparison={comparison}
                selectedAlternative={selectedAlternative}
                userEmail={firebaseUser?.email ?? null}
                userRole={userRole}
                idToken={idToken}
                savedScenarios={savedScenarios}
                savedRuns={savedRuns}
                savedReviews={savedReviews}
                adminUsers={adminUsers}
                onSignIn={() => void handleSignIn()}
                onSubmitReview={handleSubmitReview}
                onReloadScenario={handleReloadScenario}
                onUpdateUserRole={handleUpdateUserRole}
              />
            )}
          </>
        )}
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-3 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-[1380px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <span>
            PowerFlex · Synthetic Garment-Factory Planning Prototype · No Live Equipment Control
          </span>
          <span className="font-mono">
            Role: {userRole}{firebaseUser?.email ? ` · ${firebaseUser.email}` : ''}
          </span>
        </div>
      </footer>
    </div>
  );
}
