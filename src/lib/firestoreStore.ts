import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  AlternativeKey,
  JobSpec,
  PresetKey,
  ScenarioComparisonResult,
  ServiceRequirements,
  UserRole,
} from '../types/powerflex';

export interface StoredUserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StoredScenario {
  id: string;
  ownerId: string;
  name: string;
  presetKey: PresetKey;
  batteryEnabled: boolean;
  gridBudgetKwh: number | null;
  gridCapMultiplier: number;
  mandatoryJobIds: string[];
  minCompletedJobs: number;
  jobs: JobSpec[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StoredRun {
  id: string;
  scenarioId: string;
  ownerId: string;
  scenarioName: string;
  durationMode: 'nominal' | 'ai_raw' | 'ai_buffered';
  modelVersion: string;
  statusSummary: string;
  summaryMetrics: Record<string, unknown>;
  createdAt?: unknown;
}

export interface StoredReview {
  id: string;
  runId: string;
  ownerId: string;
  reviewerEmail: string;
  selectedAlternative: Exclude<AlternativeKey, 'reference'>;
  decision: 'approved' | 'rejected';
  rationale: string;
  advisoryOnlyConfirmed: boolean;
  createdAt?: unknown;
}

const BOOTSTRAP_ADMIN_EMAIL = 'mehedi01395@gmail.com';

export async function ensureUserProfile(user: User): Promise<StoredUserProfile> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as StoredUserProfile;
    }
    const assignedRole: UserRole =
      user.email === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified
        ? 'administrator'
        : 'reviewer';

    const profile: StoredUserProfile = {
      uid: user.uid,
      email: user.email ?? 'unknown@example.com',
      displayName: user.displayName ?? user.email ?? 'PowerFlex User',
      role: assignedRole,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, profile);
    return profile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listAllUsersAdmin(): Promise<StoredUserProfile[]> {
  try {
    const snap = await getDocs(collection(db, 'users'));
    return snap.docs.map((d) => d.data() as StoredUserProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function updateUserRoleAdmin(uid: string, role: UserRole): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      role,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listUserScenarios(uid: string): Promise<StoredScenario[]> {
  try {
    const q = query(
      collection(db, 'scenarios'),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc')
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as StoredScenario);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'scenarios');
  }
}

export async function saveScenarioToFirestore(params: {
  id: string;
  ownerId: string;
  name: string;
  presetKey: PresetKey;
  batteryEnabled: boolean;
  gridBudgetKwh: number | null;
  gridCapMultiplier: number;
  serviceReq: ServiceRequirements;
  jobs: JobSpec[];
}): Promise<StoredScenario> {
  const path = `scenarios/${params.id}`;
  try {
    const record: StoredScenario = {
      id: params.id,
      ownerId: params.ownerId,
      name: params.name,
      presetKey: params.presetKey,
      batteryEnabled: params.batteryEnabled,
      gridBudgetKwh: params.gridBudgetKwh,
      gridCapMultiplier: params.gridCapMultiplier,
      mandatoryJobIds: params.serviceReq.mandatoryJobIds,
      minCompletedJobs: params.serviceReq.minCompletedJobs,
      jobs: params.jobs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'scenarios', params.id), record);
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listUserRuns(uid: string): Promise<StoredRun[]> {
  try {
    const q = query(
      collection(db, 'runs'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc')
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as StoredRun);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'runs');
  }
}

export async function saveRunToFirestore(params: {
  runId: string;
  scenarioId: string;
  ownerId: string;
  comparison: ScenarioComparisonResult;
}): Promise<StoredRun> {
  const path = `runs/${params.runId}`;
  try {
    const c = params.comparison.candidates;
    const statusSummary = `cost:${c.cost.status} | deadline:${c.deadline.status} | prod:${c.production.status}`;
    const record: StoredRun = {
      id: params.runId,
      scenarioId: params.scenarioId,
      ownerId: params.ownerId,
      scenarioName: params.comparison.scenarioName,
      durationMode: params.comparison.durationMode,
      modelVersion: params.comparison.modelVersion,
      statusSummary,
      summaryMetrics: {
        costBdt: c.cost.metrics.modeledOperatingCostBdt,
        deadlineCostBdt: c.deadline.metrics.modeledOperatingCostBdt,
        productionOps: c.production.metrics.completedOperationsCount,
        referenceUnservedKwh: c.reference.metrics.unservedElectricityKwh,
      },
      createdAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'runs', params.runId), record);
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listUserReviews(uid: string): Promise<StoredReview[]> {
  try {
    const q = query(
      collection(db, 'reviews'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc')
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as StoredReview);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'reviews');
  }
}

export async function saveReviewToFirestore(params: {
  reviewId: string;
  runId: string;
  ownerId: string;
  reviewerEmail: string;
  selectedAlternative: Exclude<AlternativeKey, 'reference'>;
  decision: 'approved' | 'rejected';
  rationale: string;
}): Promise<StoredReview> {
  const path = `reviews/${params.reviewId}`;
  try {
    const record: StoredReview = {
      id: params.reviewId,
      runId: params.runId,
      ownerId: params.ownerId,
      reviewerEmail: params.reviewerEmail,
      selectedAlternative: params.selectedAlternative,
      decision: params.decision,
      rationale: params.rationale,
      advisoryOnlyConfirmed: true,
      createdAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'reviews', params.reviewId), record);
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
