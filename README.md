# PowerFlex

**Production-Aware Factory Power Resilience & Constraint-Based Scheduling**

PowerFlex is a full-stack planning and decision-support application modeled for a garment-factory shift (`08:00–16:00` across sixteen 30-minute intervals and four machine groups `M1–M4`). It evaluates production schedules alongside electrical supply constraints (grid limits, solar generation, diesel backup generator, and optional battery storage), compares optimization alternatives across eight standardized metrics, and integrates a synthetic Random Forest duration estimator with independent constraint verification and role-based advisory review.

---

## Features

- **Minimal Categorized Workspace & Light/Dark Themes**
  - Clean six-category navigation: **Overview**, **Schedule**, **Charts**, **Jobs & CSV**, **AI Estimator**, and **Review**.
  - Instant **White (Light)** and **Dark** theme toggle persisted in `localStorage`.
  - Tactile 3D-styled controls, beveled machine Gantt blocks, and 3D extruded isometric Recharts visualizations.
- **Scenario Comparison & Multi-Objective Optimization (`Overview`)**
  - Evaluates three supply presets (**Scenario A**: Normal `16 kW` grid, **Scenario B**: Restricted `8 kW` grid `10:00–14:00`, **Scenario C**: Restricted + Solar + `8 kW` Diesel Generator), optional `4 kWh` battery storage, independent grid energy quota (`kWh`) vs `-25% kW` cap reduction, and minimum-service constraints.
  - Compares **Nominal Reference Timetable**, **Simple EDF Baseline Dispatcher**, **Cost-Priority Plan**, **Delivery-Deadline-Priority Plan**, and **Maximum-Feasible-Production Plan** across eight operational, cost, fuel, and feasibility metrics.
- **3D Machine Timeline & Delivery-Risk Warnings (`Schedule`)**
  - 16-slot interactive Gantt chart (`M1` Cutting, `M2` Sewing, `M3` Finishing, `M4` Press/Pack) highlighting grid-restricted intervals and color-coded deterministic delivery risk (`buffered`, `tight`, `late or unfinished`).
- **3D Energy Dispatch & Storage Analytics (`Charts`)**
  - 3D stacked interval dispatch (Solar, Grid, Generator, Battery discharge, Unserved load vs. Job Demand and Grid Cap), 3D dual-axis Cost vs. Completion comparison, and Battery State-of-Charge (SoC) trajectory chart.
- **Job Workload Editor & Strict CSV Import/Export (`Jobs & CSV`)**
  - Live editing of operations, priorities, and mandatory flags plus server-validated CSV import (rejecting duplicate IDs, invalid machines, non-positive durations/powers, invalid due times, and dependency cycles with row-level diagnostics) and CSV comparison export.
- **AI Processing-Time Estimator (`AI Estimator`)**
  - Shift-disjoint Random Forest Regressor (`rf-duration-v1.0`) trained on 1,600 synthetic shift records (+160 shifted-complexity stress records), compared against a Process-Median baseline with a 90th-percentile validation residual buffer (`+10.8 min`), held-out shift simulation, and automatic manual-duration fallback when inputs fall outside supported ranges.
- **Independent Verification, RBAC & Advisory Review (`Review`)**
  - Separate schedule & power-balance verification engine checking complete-job processing, machine exclusivity, precedence, non-interruptible contiguity, interval power balance, fuel/grid budgets, battery SoC bounds/efficiency, and minimum-service rules.
  - Google Sign-In with `administrator`, `planner`, and read-only `reviewer` roles enforced on both backend endpoints and Firestore security rules.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4 (`@tailwindcss/vite`), Recharts, Lucide Icons
- **Backend**: Node.js, Express, `tsx`, Zod, `firebase-admin`
- **Authentication & Persistence**: Firebase Authentication (Google Sign-In) and Cloud Firestore

---

## Project Structure

```text
├── server.ts                  # Express server, Zod API routes, Firebase Admin token verification & Vite middleware
├── firestore.rules            # Firestore security rules enforcing RBAC & strict schema validation
├── firebase-blueprint.json    # Firestore collection/entity schema blueprint
├── src/
│   ├── App.tsx                # Top-level app state, Light/Dark theme switcher & 6-category navigation
│   ├── index.css              # Tailwind v4 custom dark variant, theme base styles & 3D button/Gantt utilities
│   ├── types/
│   │   └── powerflex.ts       # Shared TypeScript domain contracts
│   ├── engine/
│   │   ├── fixtures.ts        # 16-slot horizon constants, 8-job fixture & Scenario A/B/C presets
│   │   ├── dispatch.ts        # Interval supply dispatch & dynamic programming battery scheduler
│   │   ├── solver.ts          # DAG validator, EDF baseline, and lexicographical Branch-and-Bound solver
│   │   ├── checker.ts         # Independent constraint & power-balance verifier
│   │   ├── ml.ts              # Synthetic dataset generator, CART Random Forest & held-out evaluation
│   │   ├── csv.ts             # CSV parser, validator & comparison exporter
│   │   └── engine.test.ts     # Automated node:test suite for solver, checker, CSV & ML
│   ├── lib/
│   │   ├── firebase.ts        # Firebase client SDK initialization
│   │   └── firestoreStore.ts  # Typed Firestore persistence & admin role management helpers
│   └── components/
│       ├── OverviewView.tsx   # Minimal scenario bar, 4 headline KPIs & 8-metric plan matrix
│       ├── ScheduleView.tsx   # Plan selector, 3D Gantt timeline & delivery commitment table
│       ├── ChartsView.tsx     # Dedicated analytics view with Battery toggle
│       ├── ResourceCharts.tsx # 3D Recharts Dispatch, Cost/Completion & Battery SoC charts
│       ├── TimelineGantt.tsx  # 16-interval machine Gantt grid with 3D beveled job blocks
│       ├── Bar3DShape.tsx     # Custom SVG 3D isometric bar renderer for Recharts
│       ├── JobsCsvView.tsx    # Job table editor & validated CSV import/export
│       ├── AiEstimatorView.tsx# RF evaluation KPIs, 3D MAE chart & interactive batch rounding
│       ├── ReviewAuditView.tsx# Verification audit checklist, advisory decision form & history
│       └── ErrorBoundary.tsx  # React error boundary recovery UI
```

---

## Getting Started

### Prerequisites

- Node.js 20+ and npm
- Configured `firebase-applet-config.json` (already provisioned in workspace)

### Install & Run

```bash
# Install dependencies
npm install

# Start full-stack Express + Vite server on port 3000
npm run dev
```

Open `http://localhost:3000` in your browser.

### Useful Scripts

```bash
# Type-check codebase
npm run lint

# Build production frontend bundle
npm run build

# Start production server (after build)
npm run start

# Run engine unit tests (solver, battery DP, independent checker, CSV, ML)
npx tsx --test src/engine/engine.test.ts

# Lint Firestore security rules
npx eslint firestore.rules
```

---

## API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health check (`{ ok: true }`) |
| `GET` | `/api/bootstrap` | Default fixture jobs, scenario presets, initial Scenario B comparison & trained ML evaluation |
| `POST` | `/api/scenarios/compare` | Runs reference, baseline, and 3 optimized schedules with Zod input validation |
| `GET` | `/api/ml/evaluation` | Returns shift-disjoint Random Forest vs. Process-Median evaluation metrics |
| `POST` | `/api/ml/estimate` | Computes raw, buffered, and fallback-checked duration estimates for a job list |
| `POST` | `/api/csv/validate` | Validates uploaded/pasted CSV job specifications (`422` with row diagnostics on error) |
| `POST` | `/api/export/csv` | Exports the active scenario comparison summary & slot schedule as CSV |
| `POST` | `/api/verify` | Runs the independent constraint verification suite against a submitted schedule |
| `GET` | `/api/auth/session` | Verifies Firebase Bearer token and returns authenticated user role |
| `POST` | `/api/reviews/validate` | Enforces RBAC & advisory-only confirmation before recording review decisions |

---

## Safety & Advisory Boundary

PowerFlex is strictly a **planning and decision-support prototype** operating on synthetic factory fixtures and synthetic shift records. Saving scenarios or approving plans records human planning decisions only and **never transmits commands to physical machines, generators, solar inverters, or switchgear**.
