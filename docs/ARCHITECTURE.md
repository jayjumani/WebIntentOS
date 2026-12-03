# System architecture

Status: the first read-only slice, authentication boundary, authorization, business query, workflow persistence and dashboard/history/results interface are implemented locally. Synthetic PostgreSQL tests pass; the hosted Supabase workflow and source import remain unverified. See [first slice](FIRST_SLICE.md) for the exact limits.

## Confirmed guardrails

The project will develop vertical slices in a modular monolith, preserve the original dataset outside Git, and access application state only through controlled, validated handlers. AI interpretation is separate from authorization and execution. Server-side authorization is mandatory; model output is untrusted and cannot be executed as code or SQL. Sensitive demo mutations must be simulated, previewed, explicitly approved and audited, except for the narrowly scoped initial CSV ingestion approved by ADR-029. See [decisions](DECISIONS.md) for rationale and status.

## Proposed system

```mermaid
flowchart LR
 U[User] --> UI[Web UI]
 UI --> API[Authenticated server API]
 API --> I[Intent interpreter]
 I --> P[Structured intent and workflow planner]
 P --> V[Schema and workflow validation]
 V --> A[Server permission checks]
 A --> E[Execution coordinator]
 E --> R[Allowlisted action registry]
 R --> H[Domain action handlers]
 H --> D[(Application database / APIs)]
 E --> S[State verification]
 S --> D
 E --> L[(Audit history)]
 S --> API
 API --> UI
```

The browser collects intent and presents clarification, workflow previews, progress, results and approval prompts. It does not decide permissions or implement domain calculations. Accessible UI components should remain thin; presentation state is separate from domain services. Charts are a later choice driven by the first analytics slice.

The proposed Next.js App Router hosts React UI and server Route Handlers in one deployable unit. Route handlers authenticate, validate input and call domain services; they should not contain database queries or rely on browser authorization. Domain modules own orders, payments, inventory and related rules, and use explicit repositories or API clients only where warranted. User-facing errors should not leak secrets or internal details. Server operations should be observable with correlation IDs and redacted logs.

A proposed Supabase PostgreSQL database and Auth service offer relational integrity, migrations and identity. Model the schema from actual use cases and data profiling rather than copying the dataset SQL wholesale. Define tenant/ownership rules and grants with RLS for exposed tables; test allowed and denied access. Elevated keys bypass RLS and must remain server-side, used only where explicitly justified. Transactions should couple local state changes to their audit records where practical. Four local migrations define workspace policies, import staging, first-slice execution, Auth-triggered onboarding and dataset metadata. The fourth migration and hosted grants, Auth trigger, RLS and authenticated sessions require verification.

## Intent and workflow lifecycle

The interpreter maps natural language and a bounded action catalog to a structured proposal or clarification. Provider/model selection is open. The planner creates a finite workflow referencing only versioned registry operations, with typed arguments, dependencies and expected postconditions. Schema validation, bounds, resource scope, supported actions, risk and dependency checks must precede execution; model confidence is not authorization. A server permission component derives identity and privileges from trusted context, then rechecks immediately before each action. Authorization must fail closed.

The execution coordinator runs validated handlers, records transitions, and verifies the resulting application state against deterministic postconditions. Read-only actions return sourced results and defined calculations. Sensitive mutations are simulations for this demo, except initial CSV ingestion under ADR-029: show exact scope and consequences, obtain an explicit approval bound to the proposed action, and revalidate identity, permission and state before execution. Unknown intents or ambiguous targets lead to clarification, not guessed actions. Handlers must be idempotent where possible; retries of uncertain side effects require reconciliation before any repeat. Failure is recorded and reported; recovery may retry safe actions, request clarification or approval, or stop. No arbitrary code, generated SQL, or direct AI access to privileged clients is permitted.

Audit records are planned for requests, authorization/approval decisions, action attempts, outcomes and verification, correlated to actor and workflow. Minimize/redact sensitive input and result details, restrict access and enforce the approved 90-day demo retention using real time. Append-only guarantees, transaction boundaries and storage are open decisions; audit write failure must block a sensitive action unless an explicitly designed equivalent guarantee exists.

## Technology assessment

Proposed: Next.js/React/TypeScript, Tailwind CSS, shadcn/ui, Recharts, Route Handlers, Supabase PostgreSQL/Auth/RLS and migrations, Zod, Vitest, Playwright, Vercel and GitHub. The current repository uses Next.js, React, TypeScript, Supabase clients, Zod, Vitest and Playwright; hosted deployment and optional chart/component libraries remain outside this slice. Component/chart libraries should be added only with the slice that needs them. See [decision register](DECISIONS.md) for alternatives, benefits, tradeoffs and implications.

## Open decisions

- Final framework versions, package manager, runtime and hosting limits; long-running workflow durability and background execution.
- Authentication integration, permission enforcement mechanics and future sensitive approval scope and expiry.
- Schema, ingestion and data quality remediation, audit implementation/redaction, export scope and access policy.
- AI provider/model, structured-output and tool-calling reliability, evaluation corpus, privacy, latency, cost, fallback and prompt-injection controls.
- Workflow contract/versioning, concurrency, idempotency, transaction/outbox strategy, state verification semantics and recovery policy.

## References

- [Next.js Route Handlers](https://nextjs.org/docs/app/getting-started/route-handlers) and [backend-for-frontend guidance](https://nextjs.org/docs/app/guides/backend-for-frontend).
- [Supabase RLS and grants](https://supabase.com/docs/guides/database/postgres/row-level-security), [API security](https://supabase.com/docs/guides/api/securing-your-api), and [API keys](https://supabase.com/docs/guides/getting-started/api-keys).

## Review findings and clarified proposal

The initialization design left permissions, workspace scope, retries, lifecycle persistence, authorization on history, date semantics and accounting definitions unresolved. It also used a `pending` order example even though the actual orders have no such status. The source has no tenant key, and the supplied SQL has neither RLS nor production constraints. Vercel request termination cannot itself provide durable execution. The approved hackathon direction now resolves roles, demo clock, retention and read recovery; implementation remains unverified.

**Frontend:** Server-render the shell where appropriate; use a small client form for intent input, clarification, progress and paginated results, with accessible labels, keyboard behavior, error states and source/date definitions. Do not display fabricated processing. UI never chooses workspace authorization or executes domain queries.

**Backend/API:** Route Handlers are thin adapters for authentication, request validation, origin/CSRF controls and response mapping. A deterministic interpreter creates a typed intent; a planner maps it to a registry action; independent validation, permission checking, action execution, verification and audit follow. Domain service owns SQL and calculation semantics. All client and interpreter inputs are untrusted. The first slice uses one bounded request; see [first-slice contracts](FIRST_SLICE.md) and [execution semantics](WORKFLOW_EXECUTION.md).

**Identity and RBAC:** One demo workspace initially with boundaries designed for multiple workspaces. Server-verified membership and permissions plus grants and RLS enforce isolation. `admin` manages workspace/users and can access workspace-wide execution metadata and administrative audit; `analyst` executes permitted read-only intents and reads permitted results/history; `viewer` reads permitted dashboard data and shared execution metadata but cannot execute intents. Business-result access remains actor scoped and requires current data permissions. Admin privileges never bypass RLS; future sensitive actions need explicit permissions and approval. See [permission matrix](PERMISSION_MATRIX.md).

**Data and audit:** Supabase Postgres/Auth is recommended but unprovisioned. First-slice migrations should create only required workspace membership, order/payment projection, workflow state and minimal audit records, with constraints, indexes justified by plans and tests of grants/RLS. Import via staged working copies only after a reviewed plan; never use source `schema.sql` as an authorization design. Audit and execution history are server controlled and restricted to appropriate actors/workspaces. Demo audit/history retention is 90 days and admins have scoped history/audit access; tamper-evidence implementation remains open, and immutability must not be claimed until enforced and tested. Sensitive actions require durable audit coupled transactionally to their local effect.

**Execution reliability:** Steps are ordered by a validated acyclic dependency graph and run sequentially at first; each action rechecks authorization and has bounded timeout, typed inputs and postconditions. Persist state and conditional transitions, distinguish verified success from failure and unknown outcomes, do not retry uncertain side effects without reconciliation, and never assume a successful earlier step was rolled back when a later one fails. A future mutation spanning an external service requires explicit idempotency/reconciliation and durable recovery design; those guarantees are not supplied by a serverless request. The [workflow specification](WORKFLOW_EXECUTION.md) describes states and requirements without committing to premature infrastructure.

## Detailed proposed contracts

See [API contracts](API_CONTRACTS.md), [database schema](DATABASE_SCHEMA.md), [permission matrix](PERMISSION_MATRIX.md), [action registry](ACTION_REGISTRY.md) and [UI specification](UI_SPECIFICATION.md) for the current first-slice boundaries and remaining planned capabilities.

## Approved clock and retention

The business clock defaults to demo date 2026-11-30 and can be configured to use the real clock; business timezone is Asia/Kolkata. Freeze mode and business date per execution, display demo status and actual dataset coverage. Source timestamp timezone remains unknown. Audit, leases, expiration and 90-day audit/history retention use the real system/database clock, never the demo date.

## Implemented foundation

The Next.js App Router renders a responsive NovaMart overview with intentionally unavailable analytics, disabled unfinished navigation and honest intent-input feedback. Strict TypeScript, Tailwind/PostCSS, ESLint, Prettier, Vitest and Playwright are configured. A validated demo/real business clock, Supabase browser/server client factories, safe response helpers and a local read-only PostgreSQL connectivity check are present. They do not implement authentication, business queries, authorization or execution. See [README](../README.md) and ADR-020.
