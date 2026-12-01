import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import {
  DEFAULT_FIXTURE_JOBS,
  DEFAULT_SERVICE_REQUIREMENTS,
  createPresetResources,
} from './src/engine/fixtures.ts';
import { compareScenarioAlternatives } from './src/engine/solver.ts';
import { estimateAllJobDurations, getTrainedDurationModel } from './src/engine/ml.ts';
import { exportComparisonResultToCsv, parseAndValidateJobsCsv } from './src/engine/csv.ts';
import { verifyScheduleAndDispatch } from './src/engine/checker.ts';
import type { ScenarioComparisonRequest, UserRole } from './src/types/powerflex.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (!getApps().length && firebaseConfig.projectId && firebaseConfig.projectId !== 'remixed-project-id') {
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

const adminAuth = getAuth();
const BOOTSTRAP_ADMIN_EMAIL = 'mehedi01395@gmail.com';

interface AuthRequest extends Request {
  authUser?: DecodedIdToken;
  authRole?: UserRole;
}

const verifyBearerToken = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required: missing Bearer token.' });
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.authUser = decoded;
    const requestedRoleHeader = req.headers['x-powerflex-role'];
    if (decoded.email === BOOTSTRAP_ADMIN_EMAIL && decoded.email_verified) {
      req.authRole = 'administrator';
    } else if (requestedRoleHeader === 'planner') {
      req.authRole = 'planner';
    } else {
      req.authRole = 'reviewer';
    }
    return next();
  } catch {
    return res.status(401).json({ error: 'Authentication failed: invalid or expired token.' });
  }
};

// Zod schemas for strict server-side validation (NFR-02)
const jobSpecSchema = z.object({
  id: z.string().min(1).max(32),
  name: z.string().min(1).max(120),
  processType: z.enum(['cutting', 'sewing', 'finishing', 'press_pack']),
  machine: z.enum(['M1', 'M2', 'M3', 'M4']),
  powerKw: z.number().positive().max(100),
  nominalHours: z.number().positive().max(8),
  predecessorId: z.string().min(1).max(32).nullable(),
  dueTime: z.string().regex(/^\d{2}:\d{2}$/),
  priority: z.number().int().min(1).max(5),
  interruptible: z.boolean(),
  batchSize: z.number().positive().max(10000),
  nominalMinPerUnit: z.number().positive().max(60),
  setupMinutes: z.number().min(0).max(240),
  complexityFactor: z.number().positive().max(10),
  manualOverrideHours: z.number().positive().max(8).nullable().optional(),
});

const resourceConfigSchema = z.object({
  gridCapacityKw: z.array(z.number().min(0).max(500)).length(16),
  gridTariffBdtPerKwh: z.number().min(0).max(500),
  gridBudgetKwh: z.number().min(0).max(5000).nullable(),
  generatorEnabled: z.boolean(),
  generatorCapacityKw: z.number().min(0).max(500),
  generatorIdleLPerHour: z.number().min(0).max(50),
  generatorLoadLPerKwh: z.number().min(0).max(10),
  generatorFuelPriceBdtPerL: z.number().min(0).max(1000),
  generatorTankBudgetL: z.number().min(0).max(1000),
  solarEnabled: z.boolean(),
  solarProfileKw: z.array(z.number().min(0).max(500)).length(16),
  batteryEnabled: z.boolean(),
  batteryCapacityKwh: z.number().min(0).max(500),
  batteryMinSocKwh: z.number().min(0).max(500),
  batteryInitialSocKwh: z.number().min(0).max(500),
  batteryFinalMinSocKwh: z.number().min(0).max(500),
  batteryMaxPowerKw: z.number().min(0).max(500),
  batteryEfficiency: z.number().positive().max(1),
  batteryCyclingCostBdtPerKwh: z.number().min(0).max(500),
});

const compareRequestSchema = z.object({
  scenarioName: z.string().min(1).max(120),
  presetKey: z.enum(['A', 'B', 'C', 'custom']),
  jobs: z.array(jobSpecSchema).min(1).max(8),
  resources: resourceConfigSchema,
  serviceReq: z.object({
    mandatoryJobIds: z.array(z.string().min(1).max(32)).max(8),
    minCompletedJobs: z.number().int().min(0).max(8),
  }),
  durationMode: z.enum(['nominal', 'ai_raw', 'ai_buffered']),
  solverBudgetMs: z.number().int().min(0).max(25000).optional(),
});

const csvValidateSchema = z.object({
  csvText: z.string().min(1).max(50000),
});

const reviewValidateSchema = z.object({
  runId: z.string().min(1).max(128),
  selectedAlternative: z.enum(['cost', 'deadline', 'production', 'baseline']),
  decision: z.enum(['approved', 'rejected']),
  rationale: z.string().min(1).max(1000),
  advisoryOnlyConfirmed: z.literal(true),
  equipmentCommandRequested: z.literal(false).optional(),
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'powerflex-api' });
  });

  app.get('/api/bootstrap', (_req, res) => {
    const model = getTrainedDurationModel();
    const scenarioB = compareScenarioAlternatives({
      scenarioName: 'Scenario B: Restricted Supply (8 kW 10:00–14:00)',
      presetKey: 'B',
      jobs: DEFAULT_FIXTURE_JOBS,
      resources: createPresetResources('B'),
      serviceReq: DEFAULT_SERVICE_REQUIREMENTS,
      durationMode: 'nominal',
    });

    res.json({
      defaultJobs: DEFAULT_FIXTURE_JOBS,
      defaultServiceReq: DEFAULT_SERVICE_REQUIREMENTS,
      presets: {
        A: createPresetResources('A'),
        B: createPresetResources('B'),
        C: createPresetResources('C'),
      },
      mlEvaluation: model.evaluation,
      initialComparison: scenarioB,
    });
  });

  app.get('/api/ml/evaluation', (_req, res) => {
    const model = getTrainedDurationModel();
    res.json(model.evaluation);
  });

  app.post('/api/ml/estimate', (req, res) => {
    const parsed = z
      .object({
        jobs: z.array(jobSpecSchema).min(1).max(8),
        durationMode: z.enum(['nominal', 'ai_raw', 'ai_buffered']),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid job payload for AI duration estimation.',
        details: parsed.error.issues,
      });
    }

    const estimates = estimateAllJobDurations(parsed.data.jobs, parsed.data.durationMode);
    return res.json({ estimates });
  });

  app.post('/api/scenarios/compare', (req, res) => {
    const parsed = compareRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid scenario comparison configuration.',
        details: parsed.error.issues,
      });
    }

    const result = compareScenarioAlternatives(parsed.data as ScenarioComparisonRequest);
    return res.json(result);
  });

  app.post('/api/csv/validate', (req, res) => {
    const parsed = csvValidateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        valid: false,
        jobs: [],
        errors: [{ row: 1, field: 'csv', message: 'CSV text is empty or exceeds size limit.' }],
      });
    }
    const result = parseAndValidateJobsCsv(parsed.data.csvText);
    if (!result.valid) {
      return res.status(422).json(result);
    }
    return res.json(result);
  });

  app.post('/api/export/csv', (req, res) => {
    if (!req.body || !req.body.candidates) {
      return res.status(400).json({ error: 'Missing scenario comparison result for CSV export.' });
    }
    const csv = exportComparisonResultToCsv(req.body);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="powerflex_comparison.csv"');
    return res.send(csv);
  });

  app.post('/api/verify', (req, res) => {
    const parsed = z
      .object({
        jobs: z.array(jobSpecSchema).min(1).max(8),
        jobSlotMap: z.record(z.string(), z.array(z.number().int().min(0).max(15))),
        durationSlotsByJob: z.record(z.string(), z.number().int().min(1).max(16)),
        slots: z.array(z.any()).length(16),
        resources: resourceConfigSchema,
        serviceReq: z.object({
          mandatoryJobIds: z.array(z.string()).max(8),
          minCompletedJobs: z.number().int().min(0).max(8),
        }),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid schedule verification payload.' });
    }

    const report = verifyScheduleAndDispatch(parsed.data);
    return res.json(report);
  });

  // RBAC-protected advisory review validation endpoint (FR-01 & NFR-06)
  app.get('/api/auth/session', verifyBearerToken, (req: AuthRequest, res) => {
    return res.json({
      uid: req.authUser?.uid,
      email: req.authUser?.email,
      role: req.authRole ?? 'reviewer',
    });
  });

  app.post('/api/reviews/validate', verifyBearerToken, (req: AuthRequest, res) => {
    if (req.authRole === 'reviewer') {
      return res.status(403).json({
        error: 'Access denied: read-only reviewer role cannot approve, reject, or modify planning records.',
      });
    }
    const parsed = reviewValidateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid advisory review payload. Equipment control commands are prohibited.',
        details: parsed.error.issues,
      });
    }
    return res.json({
      accepted: true,
      advisoryOnly: true,
      reviewerUid: req.authUser?.uid,
      reviewerEmail: req.authUser?.email,
      role: req.authRole,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PowerFlex server running on http://0.0.0.0:${PORT}`);
    // Pre-warm ML Random Forest model once in background
    setTimeout(() => {
      getTrainedDurationModel();
    }, 50);
  });
}

startServer().catch((err) => {
  console.error('Failed to start PowerFlex server:', err);
  process.exit(1);
});
