import React, { useState } from 'react';
import type {
  AlternativeKey,
  PlanCandidate,
  ScenarioComparisonResult,
  UserRole,
} from '../types/powerflex';
import type { StoredReview, StoredRun, StoredScenario, StoredUserProfile } from '../lib/firestoreStore';

interface ReviewAuditViewProps {
  comparison: ScenarioComparisonResult;
  selectedAlternative: AlternativeKey;
  userEmail: string | null;
  userRole: UserRole | 'guest';
  idToken: string | null;
  savedScenarios: StoredScenario[];
  savedRuns: StoredRun[];
  savedReviews: StoredReview[];
  adminUsers: StoredUserProfile[];
  onSignIn: () => void;
  onSubmitReview: (params: {
    selectedAlternative: Exclude<AlternativeKey, 'reference'>;
    decision: 'approved' | 'rejected';
    rationale: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onReloadScenario: (scenario: StoredScenario) => void;
  onUpdateUserRole: (uid: string, role: UserRole) => Promise<void>;
}

export const ReviewAuditView: React.FC<ReviewAuditViewProps> = ({
  comparison,
  selectedAlternative,
  userEmail,
  userRole,
  idToken,
  savedScenarios,
  savedRuns,
  savedReviews,
  adminUsers,
  onSignIn,
  onSubmitReview,
  onReloadScenario,
  onUpdateUserRole,
}) => {
  const reviewableAlt: Exclude<AlternativeKey, 'reference'> =
    selectedAlternative === 'reference' ? 'cost' : selectedAlternative;

  const [targetAlt, setTargetAlt] = useState<Exclude<AlternativeKey, 'reference'>>(reviewableAlt);
  const [decision, setDecision] = useState<'approved' | 'rejected'>('approved');
  const [rationale, setRationale] = useState('');
  const [advisoryChecked, setAdvisoryChecked] = useState(true);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSuccess, setReviewSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const inspectedCandidate: PlanCandidate = comparison.candidates[selectedAlternative];

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewError(null);
    setReviewSuccess(null);

    if (!advisoryChecked) {
      setReviewError('Confirm that this decision is advisory-only and sends no equipment commands.');
      return;
    }
    if (!rationale.trim()) {
      setReviewError('Provide a brief planning rationale before recording a decision.');
      return;
    }

    setSubmitting(true);
    try {
      const resp = await fetch('/api/reviews/validate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          'x-powerflex-role': userRole,
        },
        body: JSON.stringify({
          runId: 'current-run',
          selectedAlternative: targetAlt,
          decision,
          rationale: rationale.trim(),
          advisoryOnlyConfirmed: true,
          equipmentCommandRequested: false,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setReviewError(data.error || `Access error (${resp.status}).`);
        return;
      }

      const res = await onSubmitReview({
        selectedAlternative: targetAlt,
        decision,
        rationale: rationale.trim(),
      });
      if (!res.ok) {
        setReviewError(res.error ?? 'Failed to persist review decision.');
      } else {
        setReviewSuccess(
          `Advisory decision (${decision.toUpperCase()} for ${targetAlt} plan) persisted cleanly. Zero equipment commands transmitted.`
        );
        setRationale('');
      }
    } catch {
      setReviewError('Network error while validating review permissions.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Independent Constraint Verification Audit */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              Independent Verification, Advisory Review &amp; History
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Auditing: {inspectedCandidate.label} · Status: {inspectedCandidate.status} · Overall Verification:{' '}
              <span
                className={
                  inspectedCandidate.verification.pass
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-rose-700 dark:text-rose-400 font-semibold'
                }
              >
                {inspectedCandidate.verification.pass ? 'PASS' : 'FAIL'}
              </span>
            </p>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Active Role: <strong className="text-slate-900 dark:text-slate-100 capitalize">{userRole}</strong>
            {userEmail ? ` (${userEmail})` : ' (Not signed in)'}
          </span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {inspectedCandidate.verification.checks.map((chk) => (
            <div
              key={chk.name}
              className="px-5 py-3 flex flex-wrap items-center justify-between gap-4 text-xs"
            >
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">{chk.name}</div>
                <div className="text-slate-600 dark:text-slate-400 mt-0.5">{chk.detail}</div>
              </div>
              <span
                className={`font-mono font-semibold ${
                  chk.passed
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {chk.passed ? 'PASS' : 'FAIL'}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Advisory Human Review & Authorization Form */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Record Advisory Review Decision
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Requires Planner or Administrator role. Read-only Reviewers and unauthenticated guests receive an explicit access error. Approval records a planning choice only and issues no machine or electrical switching command.
            </p>
          </div>

          {!userEmail && (
            <div className="py-3 border-y border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="text-slate-700 dark:text-slate-300">
                Sign in with Google to save scenarios, runs, and review decisions.
              </span>
              <button
                type="button"
                onClick={onSignIn}
                className="btn-3d-primary px-3.5 py-1.5 font-semibold rounded-lg whitespace-nowrap"
              >
                Sign in with Google
              </button>
            </div>
          )}

          <form onSubmit={handleReviewSubmit} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="review-alt"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Recommended Plan
                </label>
                <select
                  id="review-alt"
                  value={targetAlt}
                  onChange={(e) =>
                    setTargetAlt(e.target.value as Exclude<AlternativeKey, 'reference'>)
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="cost">Cost-Priority Plan</option>
                  <option value="deadline">Delivery-Deadline-Priority Plan</option>
                  <option value="production">Maximum-Feasible-Production Plan</option>
                  <option value="baseline">Simple EDF Baseline</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="review-decision"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Decision
                </label>
                <select
                  id="review-decision"
                  value={decision}
                  onChange={(e) => setDecision(e.target.value as 'approved' | 'rejected')}
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="approved">Approve Plan</option>
                  <option value="rejected">Reject Plan</option>
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="review-rationale"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Planner / Management Rationale
              </label>
              <textarea
                id="review-rationale"
                rows={3}
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                placeholder="Document trade-offs reviewed (operating cost, fuel reserve, lot deadlines)..."
                className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={advisoryChecked}
                onChange={(e) => setAdvisoryChecked(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Confirm advisory-only boundary: this approval records a human decision and triggers zero industrial equipment commands.
              </span>
            </label>

            {reviewError && (
              <div
                role="alert"
                className="text-xs text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg px-3 py-2"
              >
                {reviewError}
              </div>
            )}
            {reviewSuccess && (
              <div className="text-xs text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg px-3 py-2">
                {reviewSuccess}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="btn-3d-primary px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
            >
              {submitting ? 'Recording...' : 'Submit Advisory Decision'}
            </button>
          </form>
        </section>

        {/* Persisted History & Reload */}
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Saved Scenarios, Runs &amp; Review Log
          </h2>

          {!userEmail ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sign in with Google to persist and reload saved scenario snapshots, run histories, and review audit logs.
            </p>
          ) : (
            <div className="space-y-4 text-xs">
              <div>
                <h3 className="font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                  Saved Scenarios ({savedScenarios.length})
                </h3>
                {savedScenarios.length === 0 ? (
                  <p className="text-slate-500 dark:text-slate-400">
                    No saved scenarios yet. Use Save Snapshot on the Overview page.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-36 overflow-y-auto">
                    {savedScenarios.map((sc) => (
                      <div key={sc.id} className="flex items-center justify-between gap-2 py-2.5">
                        <div>
                          <div className="font-medium text-slate-900 dark:text-slate-100">{sc.name}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                            Preset {sc.presetKey} · Battery {sc.batteryEnabled ? 'On' : 'Off'} · Min {sc.minCompletedJobs}/8
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onReloadScenario(sc)}
                          className="btn-3d-secondary px-2.5 py-1 text-xs font-medium rounded-md"
                        >
                          Reload
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                  Saved Runs ({savedRuns.length})
                </h3>
                {savedRuns.length === 0 ? (
                  <p className="text-slate-500 dark:text-slate-400">No saved runs yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-32 overflow-y-auto">
                    {savedRuns.map((run) => (
                      <div key={run.id} className="py-2 flex justify-between gap-2">
                        <span className="font-medium text-slate-800 dark:text-slate-200">{run.scenarioName}</span>
                        <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                          {run.durationMode} · {run.statusSummary}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                  Review Decisions ({savedReviews.length})
                </h3>
                {savedReviews.length === 0 ? (
                  <p className="text-slate-500 dark:text-slate-400">No review decisions recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-32 overflow-y-auto">
                    {savedReviews.map((rev) => (
                      <div key={rev.id} className="py-2">
                        <div className="flex justify-between font-medium text-slate-900 dark:text-slate-100">
                          <span className="uppercase">{rev.decision} · {rev.selectedAlternative}</span>
                          <span className="text-slate-500 dark:text-slate-400">{rev.reviewerEmail}</span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-400 mt-0.5">{rev.rationale}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Admin RBAC Management (only visible to Administrator) */}
      {userRole === 'administrator' && adminUsers.length > 0 && (
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Administrator Access Control · User Roles
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Assign administrator, planner, or read-only reviewer permissions (FR-01).
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
                  <th className="py-2.5 px-4 font-semibold">User</th>
                  <th className="py-2.5 px-4 font-semibold">Email</th>
                  <th className="py-2.5 px-4 font-semibold">Assigned Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {adminUsers.map((u) => (
                  <tr key={u.uid}>
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">{u.displayName}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300">{u.email}</td>
                    <td className="py-2.5 px-4">
                      <select
                        aria-label={`Role for ${u.email}`}
                        value={u.role}
                        onChange={(e) => void onUpdateUserRole(u.uid, e.target.value as UserRole)}
                        className="px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        <option value="administrator">administrator</option>
                        <option value="planner">planner</option>
                        <option value="reviewer">reviewer</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
