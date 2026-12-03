# Architectural decision register

Date for initial entries: 2026-12-01. **Accepted** means a project guardrail selected for this initialization, not a claim of implementation. **Proposed** means subject to validation and finalization. Future entries may also be Rejected or Superseded; do not silently replace accepted decisions. All entries relate to [architecture](ARCHITECTURE.md), [data flow](DATA_FLOW.md) and, where applicable, the [dataset assessment](DATASET.md).

## ADR-001 — Modular monolith and vertical slices

- **Status:** Accepted. **Context:** A single demonstration must connect UI, authorization, domain behavior and persistence with a small initial team.
- **Decision:** One modular deployable application, developed in verified vertical slices with explicit domain and infrastructure boundaries.
- **Alternatives:** Microservices offer independent deployments and scaling but add network, operations, coordination and security complexity without demonstrated need; an unstructured monolith is simpler initially but erodes boundaries.
- **Consequences:** Easier local development and end-to-end changes; components share deployment and scaling. Extract services only when evidence justifies the operational cost.

## ADR-002 — Frontend framework and UI

- **Status:** Proposed. **Context:** Interactive, accessible, server-integrated business workflows and reporting.
- **Decision:** Evaluate Next.js App Router, React and strict TypeScript; Tailwind, shadcn/ui and Recharts only when needed.
- **Alternatives:** Vite/React with a separate API is simpler for a client-only app but adds a deployment/integration boundary; Vue/Nuxt is viable but changes the proposed React ecosystem. CSS modules reduce dependencies but offer fewer utility conventions; a packaged UI library accelerates setup but brings its own styling and dependency constraints; other chart libraries or native visualizations may suit specific requirements.
- **Consequences:** Shared TypeScript and React ecosystem, server rendering and routing; framework coupling, server/client complexity and dependency upkeep. shadcn/ui copies components requiring local maintenance; Tailwind and charts require accessibility and bundle-size review. Versions and actual need remain open.

## ADR-003 — Backend API

- **Status:** Proposed. **Context:** The demo needs authenticated APIs and domain actions without a separate deployment initially.
- **Decision:** Next.js server Route Handlers as thin HTTP boundaries over domain services and controlled handlers.
- **Alternatives:** A separate NestJS/Express API provides independent scaling and runtime control but adds a service boundary; server actions alone integrate tightly with UI but are less explicit as a general API boundary.
- **Consequences:** One codebase and deployment; hosting request duration, background work and durable execution must be validated before relying on this design. See [Next.js Route Handlers](https://nextjs.org/docs/app/getting-started/route-handlers).

## ADR-004 — Relational persistence

- **Status:** Proposed. **Context:** Linked commerce records, transaction integrity, audit and scoped queries.
- **Decision:** Supabase-managed PostgreSQL with versioned migrations and appropriate grants and RLS; design tables only for validated slices.
- **Alternatives:** Self-managed PostgreSQL provides control and portability but more operations; a document store gives flexible documents but complicates relational joins and integrity; SQLite is simple locally but changes concurrent hosted operation and access control.
- **Consequences:** SQL joins, constraints and RLS; managed service dependence, policy complexity and migration discipline. Grants and RLS must be tested together; elevated service credentials bypass RLS. See [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security).

## ADR-005 — Authentication and authorization

- **Status:** Proposed for provider; server enforcement is an accepted guardrail under ADR-011. **Context:** Authenticated actors need scoped business permissions, including sensitive operations.
- **Decision:** Evaluate Supabase Auth with verified server sessions, application-level authorization and database RLS as defense in depth.
- **Alternatives:** Auth.js plus another identity provider reduces reliance on Supabase Auth but adds integration work; custom authentication adds security and maintenance burden. Client-only checks are rejected because clients are untrusted.
- **Consequences:** Integrated identity and database claims; tenant model, role source, token freshness, approval policy and recovery remain open. Privileged credentials stay server-side. See [Supabase Auth architecture](https://supabase.com/docs/guides/auth/architecture).

## ADR-006 — Input and contract validation

- **Status:** Proposed. **Context:** HTTP input, model output and handler arguments cross trust boundaries.
- **Decision:** Evaluate Zod schemas at runtime in addition to strict TypeScript.
- **Alternatives:** JSON Schema/Ajv offers portable schema interoperability but introduces a different authoring workflow; hand-written checks reduce dependencies but risk drift and omissions as contracts grow. Static types alone cannot validate external input.
- **Consequences:** Shared, composable runtime validation and inferred types; dependency and schema/version maintenance. Never treat valid shape as permission.

## ADR-007 — Testing

- **Status:** Proposed. **Context:** Business calculations, security and integrated user flows need different checks.
- **Decision:** Evaluate Vitest for unit/integration tests, Playwright for browser flows, and database policy tests alongside RLS migrations.
- **Alternatives:** Jest is mature but adds another configuration path; Cypress is a viable browser runner with different tradeoffs; manual checks alone are not repeatable. Database policy tests cannot be replaced by mocked UI tests.
- **Consequences:** Fast feedback plus end-to-end confidence; browser and database suites add setup and runtime costs. Test scope and CI environment remain open.

## ADR-008 — Deployment and source control

- **Status:** Proposed for hosting and remote; local Git initialized. **Context:** A Next.js application needs repeatable deployment and review.
- **Decision:** Evaluate Vercel and GitHub when application and account requirements are established.
- **Alternatives:** A Node.js host or another cloud provides control and portability but needs more platform configuration; other Git hosts offer similar workflows. Static-only hosting is insufficient if server handlers are required.
- **Consequences:** Convenient Next.js deployment and review workflows, balanced against provider limits, cost and lock-in. No remote, hosting account, CI or deployment has been configured.

## ADR-009 — AI integration

- **Status:** Proposed. **Context:** Natural language must become safe, structured operations with graceful handling of uncertainty.
- **Decision:** Keep interpretation behind a narrow contract and postpone provider/model selection. Evaluate structured outputs, tool calls, reliability, latency, privacy, cost, integration and failure behavior with a representative corpus.
- **Alternatives:** A rules-only parser is deterministic and inexpensive but has limited language coverage; a direct provider integration is simpler initially but couples domain logic and testing to one vendor. Provider-specific selection without evaluation is premature.
- **Consequences:** Supports evaluation and substitution at a small boundary, but requires explicit contract and test investment. The model proposes; deterministic validation, permissions and handlers retain control. No provider or SDK is selected.

## ADR-010 — Dataset handling

- **Status:** Accepted. **Context:** The external dataset is synthetic according to its README but contains customer-like fields, inconsistencies and demo workflow examples.
- **Decision:** Preserve source files outside Git, inspect and document aggregates, use working copies for any future transformations, and do not import until a data plan is approved. Do not execute seeded approvals.
- **Alternatives:** Commit/import all raw files immediately for convenience; rejected because unnecessary data exposure, quality issues and premature schema commitments outweigh convenience. Generate new data instead would lose the supplied scenario context.
- **Consequences:** Reproducible ingestion and remediation must be designed later; collaborators need access to a separately supplied dataset. See [dataset assessment](DATASET.md).

## ADR-011 — Controlled execution safety

- **Status:** Accepted. **Context:** Interpretation can be wrong or adversarial, while application actions may alter business state.
- **Decision:** Only validated, allowlisted action handlers with server-side per-action authorization may access state. Never execute model-generated code or SQL. Sensitive demo mutations require preview, explicit approval, revalidation, simulation, verification and an audit trail.
- **Alternatives:** Direct model-generated SQL/code offers flexibility but cannot meet the trust boundary; client-only permissions can be bypassed. Fully manual navigation avoids execution risk but fails the product objective.
- **Consequences:** Smaller safe operation catalog and explicit implementation/testing effort; unknown intents require clarification or refusal. Durable scheduling, audit storage and approval mechanics remain proposed.

## Review outcome, 2026-12-01: recommended stack pending user approval

The prior Accepted decisions ADR-001, ADR-010 and ADR-011 remain unchanged. ADR-002–009 remain **Proposed**: this technical recommendation is not implementation approval. Install components only when a slice needs them. Runtime and package versions should be selected and pinned after verifying current compatibility and support.

| Technology          | Fit and rejected alternative                                                                                                            | Performance                                                                                                         | Security                                                                                                                 | Complexity and maintainability                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Next.js             | Recommended App Router and Route Handlers: cohesive web/server deployment; Vite plus separate server adds integration and hosting.      | Server rendering can reduce client JS; serverless cold starts and host deadlines need measurement.                  | Server boundary supports enforcement but handlers still must authenticate, authorize and validate; cache policy matters. | One deployable unit, at cost of framework conventions and upgrades.                           |
| React               | Recommended for interactive, accessible UI and Next.js integration; Vue would be viable but requires a different ecosystem.             | Component boundaries and server rendering manage bundle size; large client trees cost runtime.                      | Escape untrusted content; avoid unsafe HTML and client-side authorization.                                               | Broad ecosystem, but component and dependency discipline required.                            |
| TypeScript          | Recommended strict typing shared across layers; plain JS loses static checks.                                                           | Types erase at runtime; build/typecheck adds developer time.                                                        | Does not validate external data; runtime schemas still required.                                                         | Strong refactoring support; types and versions require upkeep.                                |
| Tailwind CSS        | Recommended when UI begins; CSS modules are viable but less aligned with shared utility conventions.                                    | Static generation can keep CSS small; measure output.                                                               | Not an authorization mechanism; avoid dynamic untrusted class generation.                                                | Fast consistent styling; utility-heavy markup and upgrades require review.                    |
| shadcn/ui           | Recommended selectively for accessible primitives; a monolithic UI kit adds dependency and design constraints.                          | Install only used components; inspect client bundle.                                                                | Review copied code and transitive libraries, update vulnerabilities.                                                     | Components become owned source, so accessibility and upgrades remain our responsibility.      |
| Recharts            | Defer until a chart is required; native tables suffice for first slice and avoid chart bundle.                                          | Client JS and chart rendering grow with data; aggregate and bound data.                                             | Respect authorization and avoid leaking tooltip data.                                                                    | React integration is convenient; accessibility and component maintenance need testing.        |
| Supabase PostgreSQL | Recommended relational store, migrations and tested RLS; self-hosted Postgres adds operations, document DB complicates joins/integrity. | Index and bound queries, pool connections, co-locate regions and measure.                                           | Apply grants and RLS to every exposed table; secret/service role bypasses RLS.                                           | Managed operations save effort but add provider dependence, migration and policy obligations. |
| Supabase Auth       | Recommended for demo identity; Auth.js with another provider adds integration and custom auth adds security burden.                     | Token validation and refresh add network/CPU cost; check region and freshness.                                      | Verify identity server-side, use trusted role data, protect cookies/CSRF, never use browser checks as authority.         | Integrated with Postgres; session lifecycle and role revocation need tests.                   |
| Zod                 | Recommended for runtime trust-boundary validation; Ajv/JSON Schema is interoperable but adds schema workflow, hand checks drift.        | Validate bounded input and outputs; schema parsing has CPU cost.                                                    | Shape checks do not authorize; reject unknown fields and limit input.                                                    | Type inference helps consistency, but schemas need versioning.                                |
| Vitest              | Recommended unit/integration runner; Jest is viable but offers less alignment with a modern TypeScript toolchain.                       | Fast isolated tests; real DB tests require separate environment.                                                    | Test negative authorization and validation, not only mocks.                                                              | Lightweight feedback with config/version upkeep.                                              |
| Playwright          | Recommended for key browser journeys; Cypress is viable, manual-only coverage is insufficient.                                          | Browser runs cost CI time; keep suite focused.                                                                      | Exercise sessions and cross-user denial with synthetic credentials.                                                      | Cross-browser coverage at cost of fixtures and maintenance.                                   |
| Vercel              | Recommended deployment candidate for Next.js; a general Node host offers more runtime control but more operations.                      | Regional placement, function duration/cold starts and connection limits constrain workloads; benchmark chosen plan. | Keep secrets server-side and secure previews/environment access.                                                         | Convenient deployment, but cost/limits and vendor reliance require periodic review.           |

Sources: [Next.js backend guidance](https://nextjs.org/docs/app/guides/backend-for-frontend), [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Supabase SSR](https://supabase.com/docs/guides/auth/server-side), [Vercel function limits](https://vercel.com/docs/functions/limitations). Supabase's SSR guide labels its SSR package beta; verify version and stability before adoption.

## AI provider evaluation (ADR-009, still Proposed)

No provider or model is selected and no provider has been benchmarked. OpenAI offers [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs) and [function calling](https://developers.openai.com/api/docs/guides/function-calling); Anthropic offers [structured outputs and strict tool use](https://platform.claude.com/docs/en/build-with-claude/structured-outputs); Google Gemini offers [structured output](https://aistudio.google.com/docs/structured-output) and [function calling](https://aistudio.google.com/docs/function-calling). Schema subsets, refusal and truncation behavior, availability, data retention and region differ by model/API and change over time. Shape conformance never guarantees correct intent or authorization. For this first slice, use deterministic parsing and clarification; do not conflate it with a general natural-language capability.

Before choosing, run the same held-out synthetic corpus across current eligible models: correct operation/parameters, ambiguous and unsupported requests, prompt injection, refusal/truncation, schema errors and authorization-boundary cases. Report exact model/version and configuration; measure false-execution and clarification rates, schema-valid and semantically correct rates, p50/p95 end-to-end latency, timeout/retry rate and estimated cost per successful request including input/output tokens, retries, caching and tool fees. Establish acceptance thresholds and privacy/retention requirements before testing, compare terms and region, and test graceful failure. Review current [OpenAI pricing](https://platform.openai.com/pricing/), [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing) and [Gemini pricing](https://aistudio.google.com/docs/pricing) at evaluation time. No numeric cost or latency rankings are claimed without measured workload.

## ADR-012 — First slice and workflow semantics

- **Status:** Accepted for the hackathon direction; not implemented. **Context:** There is no pending order status in the supplied data, while payment status can be pending; the full workflow goal needs an honest, small first proof.
- **Decision:** Recommend orders with pending payments over seven explicitly defined calendar dates, using a single synchronous read-only registered action, deterministic interpreter, authorization, persistent history and audit. See [first slice](FIRST_SLICE.md) and [execution specification](WORKFLOW_EXECUTION.md).
- **Alternatives:** Treat processing orders as pending without asking, rejected as an unsupported semantic assumption; use an LLM or generic durable workflow infrastructure in the first slice, deferred until evaluated and needed. A simple order list without intent/history would not exercise the requested path.
- **Consequences:** Focused verifiable implementation and lower integration risk, but limited language support and no proof of mutation or durable multi-step recovery. This is approved direction, not implemented functionality.

## ADR-013 — API compatibility and versioning

- **Status:** Proposed, awaiting approval. **Context:** The first-slice contract already uses `/api/workflows`, while future clients need a safe way to evolve interfaces.
- **Decision:** Treat the existing unversioned paths as the initial logical API version; allow compatible additive response changes and retain strict request validation. Introduce a separately reviewed path such as `/api/v2` for breaking changes, with a documented migration/deprecation period. Version intent, workflow and registry actions independently.
- **Alternatives:** Rename the first endpoints to `/api/v1` now, rejected for this draft because it would alter the current slice specification; version solely in headers, deferred because path-based major versions make coexistence and migration easier to inspect.
- **Consequences:** Preserves the unversioned POST and supports separately versioned major routes; execution retrieval now uses `/api/executions` (ADR-019), but creates an unversioned initial API and future compatibility work. Exact version lifetime, idempotency-header syntax and deprecation policy remain open. Related: [API contracts](API_CONTRACTS.md), [first slice](FIRST_SLICE.md).

## ADR-014 — Demo workspace and role policy

- **Status:** Accepted as hackathon direction; not implemented.
- **Context:** The earlier viewer/operator/admin proposal differs from the requested admin/analyst/viewer model, including who can start read workflows and see workspace history.
- **Decision:** Use one demo workspace with multi-workspace-safe isolation and explicit capability grants; analysts may initiate allowed read intents, viewers cannot initiate workflows, and administrators may access sanitized workspace history/audit only with explicit grants and separate scoped interfaces.
- **Alternatives and reasons:** Retain the earlier viewer/operator/admin mapping, deferred because it does not match the newly requested role model; blanket administrative access, rejected as inconsistent with least privilege and workspace isolation.
- **Consequences:** Permission, API and UI/schema contracts now reflect workspace-visible sanitized history and admin workspace history; other actors’ result rows remain restricted. Membership implementation and future sensitive-action approvals require tests and later detailed design. Related: [approval package](FINAL_ARCHITECTURE_APPROVAL.md), [permission matrix](PERMISSION_MATRIX.md), [API contracts](API_CONTRACTS.md).

## ADR-015 — Reproducible staged demo ingestion

- **Status:** Accepted as hackathon direction; ADR-010 remains accepted and unchanged. No import has occurred.
- **Context:** Source files are external and immutable, contain quality issues, and lack application workspace identifiers. The first action must not silently omit relevant orders or payments.
- **Decision:** Use restricted raw-value staging, versioned validation and quarantine/reporting, then an all-or-nothing workspace-scoped minimal orders/payments promotion; identify reruns by source digests and versioned rules. Exclude refunds from the first business projection.
- **Alternatives and reasons:** Directly load supplied SQL/CSVs, rejected because validation, RLS and provenance would be inadequate; silently skip invalid rows, rejected because results could appear complete while incomplete. An overwrite/upsert policy for changed snapshots remains open.
- **Consequences:** Requires staging isolation, transactional promotion, audited reports and rerun tests. Source timestamp ambiguities and refund issues remain preserved rather than inferred. Related: [approval package](FINAL_ARCHITECTURE_APPROVAL.md), [dataset assessment](DATASET.md).

## ADR-016 — Demo audit and history retention

- **Status:** Accepted 90-day demo retention direction and workspace-scoped administrative access. A local opt-in cleanup function is defined but is not deployed or scheduled.
- **Context:** The system needs actor and workspace accountability without unnecessarily retaining prompts or sensitive business data.
- **Decision:** Use 90-day retention for audit events from occurrence and terminal workflow history from terminal time, separate from active/unknown workflow recovery and other data retention; explicitly scoped, audited admin access and fail-closed protected reads when audit finalization fails.
- **Alternatives and reasons:** Indefinite retention increases unnecessary exposure; no persisted audit prevents accountability. An arbitrary shared 90-day period for staging, backups, idempotency and unresolved workflows is rejected because their operational needs differ.
- **Consequences:** Needs enforced deletion/holds, backup policy, independent handling of audit outages, restricted admin access and integrity tests; The exact cleanup and backup implementation must be verified. Related: [approval package](FINAL_ARCHITECTURE_APPROVAL.md), [database schema](DATABASE_SCHEMA.md).

## ADR-017 — Recovery for synchronous read workflows

- **Status:** Accepted read-only recovery direction; numeric timing values are initial configurable defaults, not separately approved guarantees. Not implemented or verified.
- **Context:** A browser disconnect or serverless termination may leave a persisted workflow in progress, and a later worker can race a recovery attempt.
- **Decision:** Use a bounded request and claim lease, database-clock activity, conditional stale-read failure with audit, and token fencing; no automatic rerun. Reconnect reads persisted status under current authorization. Proposed initial time values and limitations are in the approval package.
- **Alternatives and reasons:** Assume a serverless request continues, rejected because termination is possible; automatically rerun stale work, rejected because it obscures attempts and does not generalize to uncertain side effects; a durable queue now is deferred because the initial slice is a bounded read.
- **Consequences:** Requires transactional claims and race tests; reconnect retrieves authorized first-page results independently of the submission key through ADR-019. Future side effects require unknown-outcome reconciliation and stronger durability. Related: [approval package](FINAL_ARCHITECTURE_APPROVAL.md), [workflow execution](WORKFLOW_EXECUTION.md), [API contracts](API_CONTRACTS.md).

## ADR-018 — Business clock and demo coverage

- **Status:** Accepted for the hackathon; presentation requirement superseded by ADR-021.
- **Context:** The static source data ages out of a real-clock seven-day window, and source timestamps lack timezone evidence.
- **Decision:** Use a configurable clock: demo mode defaults to 2026-11-30 and real-clock mode is separately available. The business timezone is Asia/Kolkata; freeze the business date per execution and query seven calendar dates including it. Show the demo indicator and actual data coverage. Use real time for security, audit, leases and retention; preserve source timestamps as strings with unknown source timezone.
- **Alternatives and reasons:** A silent fixed clock would mislead users; silently shifting records would fabricate data. Real clock only would make the static demo age out.
- **Consequences:** The UI and execution metadata must expose mode, date and coverage; different clock modes affect results but never operational deadlines. Source timezone remediation remains separate. Related: [first slice](FIRST_SLICE.md), [UI specification](UI_SPECIFICATION.md).

## ADR-019 — Execution history and reconnect API

- **Status:** Accepted for the hackathon direction; not implemented.
- **Context:** The former workflow GET design required the original request/key to recover a first page after reload and did not support workspace administrative history.
- **Decision:** Keep POST `/api/workflows` for submission; use GET `/api/executions` and GET `/api/executions/{id}` for authorized, persisted history and state. Owner/data-authorized detail returns a fresh first page; page access also has a dedicated results endpoint. Idempotency keys deduplicate submission only.
- **Alternatives and reasons:** Persisting raw prompts/keys in the browser is rejected for privacy and reliability; requiring users to resubmit on reload is rejected because it creates a second execution and impairs history.
- **Consequences:** Each GET needs server and RLS authorization, scoped visibility, audit, safe responses and tests; re-queried rows can change and are not a historical snapshot. Related: [API contracts](API_CONTRACTS.md), [permission matrix](PERMISSION_MATRIX.md).

## ADR-020 — Local runtime and build tooling

- **Status:** Accepted for this foundation; implemented locally.
- **Context:** The installed current Supabase client requires Node 22+, while this machine's default Node 20 is incompatible. Next.js's Turbopack CSS worker could not bind a local port in the implementation environment; the Next lint plugin tree declares ESLint 9 peer compatibility.
- **Decision:** Target Node 24 with an `.nvmrc`; use Next.js Webpack mode for development and production builds. Use ESLint 9 to satisfy the Next.js plugin peer requirements, and Vitest with Vite 7 for compatible, vulnerability-free test dependencies at installation time.
- **Alternatives and reasons:** Node 20 is rejected because it does not meet the Supabase dependency's engine requirement. Turbopack remains a future option where the local worker can bind a port. ESLint 10 currently triggers peer conflicts with the installed Next plugin tree; revisit when supported.
- **Consequences:** Developers need Node 24; Webpack may have different performance from Turbopack. ESLint 9 is reported deprecated by the current npm registry and should be revisited with the Next.js tooling upgrade. Related: [README](../README.md), [architecture](ARCHITECTURE.md).

## ADR-021 — Focused dashboard presentation

- **Status:** Accepted for the current dashboard by the user's UI refinement direction.
- **Context:** The dashboard foundation showed a clock, coverage placeholder, and empty analytics before the underlying business capabilities were available. The user requested a focused intent workspace and activity view.
- **Decision:** Omit the demo clock, demo badge and dataset coverage from the current dashboard; remove empty metrics and charts. Keep the configurable business clock, source timestamp rules and execution-time date semantics from ADR-018 unchanged.
- **Alternatives and reasons:** Keep the original presentation, which conflicts with the requested streamlined UI; replace it with fabricated values, which is unacceptable.
- **Consequences:** The dashboard does not expose clock mode, business date or coverage; this creates a transparency tradeoff for a future data-backed demo. The first-slice results must still show their actual applied date range and source semantics. Other execution and audit requirements remain unchanged.

## ADR-022 — Milestone 2 action naming and result scope

- **Status:** Accepted as user-directed milestone scope; action identifier superseded by ADR-024.
- **Context:** The milestone explicitly names `orders.search_pending_payments` and requests payment amounts, aggregate pending amounts and customer information, beyond the original minimal projection.
- **Decision:** Use the requested action identifier for the future registered handler and retain exact source payment amounts in the workspace-scoped payment projection. Extend result contracts and permissions before exposing additional customer data or aggregates; do not conflate payment and order statuses or mix currencies.
- **Alternatives and reasons:** Retain the previous identifier and five-field result, which would not satisfy the newer milestone request; expose customer records under existing order permission without review, which would weaken least privilege.
- **Consequences:** New result fields require server and RLS authorization, decimal-safe serialization, defined aggregation and contract tests. The handler, result API and customer projection are now implemented locally under ADR-024. Existing date, workspace and audit requirements remain in force.

## ADR-023 — Backend-only business reads

- **Status:** Accepted for this milestone's foundation; locally tested, not deployed.
- **Context:** The milestone requires registered backend handlers to be the only application-data access path and requires audited protected results. Direct browser SELECT grants could bypass that workflow.
- **Decision:** Deny direct business-table reads to browser roles. Reserve a non-login backend-reader role that inherits authenticated RLS policies for a future controlled, audited handler; do not grant that role to browser sessions.
- **Alternatives and reasons:** Direct authenticated table reads would allow users to bypass workflow auditing; a service-role business read would bypass RLS. Both are inconsistent with the requested boundary.
- **Consequences:** The action and narrowly authorized database entry point are implemented locally and need hosted verification. Supabase role creation, ownership, RLS behavior and invocation must be verified in the target project before use; the migration is not a working execution path by itself.

## ADR-024 — First-slice execution and owner-visible requests

- **Status:** Accepted as user-directed milestone scope; implemented locally, hosted verification pending.
- **Context:** The latest milestone names `orders.find_with_pending_payments` and requires original requests in execution history, exact payment totals and customer information. ADR-022 used an earlier action name and proposed a narrower result.
- **Decision:** Register the latest specified identifier. Store the request for its owner, while shared/admin history exposes only sanitized metadata. Require a separate `customers.read` grant for names. Execute fixed server-only RPCs as a non-login RLS-bound reader after verifying the actor.
- **Alternatives:** Preserve the older action name or omit request text; expose all requests or customer names to shared history; query business tables directly as a bypass-RLS service role.
- **Reasons for selection:** The chosen behavior matches the latest scope, supports reload/history and limits customer and prompt exposure; RLS still governs business reads.
- **Consequences:** Original requests increase stored sensitive-data exposure. Access is owner-scoped. The demo cleanup function is defined locally but has no schedule or hosted deployment; permissions and RLS must be verified on Supabase. No browser receives the server secret.

## ADR-025 — Opt-in demo retention execution

- **Status:** Local implementation under the approved 90-day demo direction; hosted deployment and scheduling are not approved or performed.
- **Context:** Demo history and audit need 90-day cleanup, while production retention is undecided and active workflows or newer audit references must not be removed prematurely.
- **Decision:** Default every workspace to an unconfigured retention profile. Permit a trusted database administrator to explicitly opt a confirmed demo workspace into bounded, transactionally executed cleanup. Keep active/uncertain workflows and any terminal workflow needed by retained or cross-workspace audit events; remove dependent rows before an eligible workflow.
- **Alternatives:** Apply 90 days to every workspace automatically, which would assume a production policy; delete every eligible workflow with cascading audit deletion, which could remove newer audit records; schedule cleanup automatically, which would require a separately authorized, environment-specific scheduler and identity.
- **Reasons:** Explicit opt-in separates the approved demo policy from production and makes foreign-key and recovery protections enforceable without broadening application-role privileges.
- **Consequences:** The function is local until deployed and is not scheduled. Batching and safety holds can retain records beyond 90 days; administrators must arrange an approved demo schedule and monitor cleanup. Related: [database schema](DATABASE_SCHEMA.md).

## ADR-026 — Fail-closed demo imports and unverified payment currency

- **Status:** Accepted for the local implementation under the user's Phase 1 direction; hosted behavior remains unverified.
- **Context:** A confirmation flag cannot identify a non-production database, and source documentation does not establish the currency of a payment amount. Existing migration files may already be applied elsewhere and must not be silently edited.
- **Decision:** Require an independently administrator-approved project reference, exact direct endpoint and certificate/hostname-verified TLS before the import tool connects; always reject the known production project. Strip payment amounts and order-currency-labeled payment totals from server API results and the UI until their source semantics are established. Preserve order amounts and currencies.
- **Alternatives:** Trust a confirmation flag or arbitrary hostname; infer payment currency from matching values; modify existing migrations to remove calculated fields.
- **Reasons for selection:** Explicit approval and verified endpoint identity reduce accidental targeting, while withholding uncertain payment values avoids presenting an unverified financial claim without changing migration history.
- **Consequences:** No import target is approved by default; the local allowlist is an administrator attestation, not independent proof of project classification. The existing RPC still computes payment totals internally, so its service credential remains trusted and its raw response must not be exposed. Restore those fields only after source-contract review or a separately reviewed corrective migration.

## ADR-027 — Atomic onboarding and workspace-owned dataset metadata

- **Status:** Local implementation under the user's multi-business direction; migration, Auth integration and policies not verified on Supabase.
- **Context:** Independent users need an owner workspace when their Auth account is created, without a partial account/workspace state. The existing role set has admin, analyst and viewer but no owner role. Dataset metadata needs workspace boundaries before upload exists.
- **Decision:** Add an Auth insert trigger that creates an admin membership, separate unique owner designation, workspace and explicit grants in the Auth transaction. A service-only readiness RPC gates the registration action. Add workspace-scoped dataset and import-history tables with composite membership/dataset FKs, RLS, no browser write grants and one active dataset per workspace. Use a new migration.
- **Alternatives:** Create the workspace in a second application request, which can leave orphaned accounts; accept client-supplied workspace IDs; add arbitrary dynamic tables for uploads.
- **Reasons:** The database transaction provides a single commit boundary, existing roles remain compatible, and fixed workspace-scoped tables support the hackathon without arbitrary SQL.
- **Consequences:** Trigger creation and ownership on the platform Auth table require isolated Supabase verification. Direct Auth sign-up must remain disabled until the trigger is installed and verified; the application preflight cannot prevent direct clients. Existing users need a separate reconciliation plan. Dataset metadata does not implement uploading or link existing workspace-scoped records to individual dataset versions.

## ADR-028 — Non-enumerating registration and token-hash confirmation

- **Status:** User-directed local implementation; real Auth email templates, delivery and cookie sessions remain unverified.
- **Context:** Signup providers can return different errors for duplicate email addresses, and the app previously had no server-side email confirmation exchange. Direct browser-provided redirect destinations would permit open redirects.
- **Decision:** Once signup is attempted, return one generic public result for provider success, duplicate and uncertain failure, logging only fixed diagnostics. Do not persist the signup session. Bind token-hash confirmation to a random HttpOnly state cookie in the browser that initiated registration, then use the cookie-backed server client and fixed relative redirects; reject unexpected parameters and PKCE code callbacks.
- **Alternatives:** Reveal provider errors or persist a signup session, which can reveal account existence; support user-controlled redirects or an unconfigured PKCE path; disable email confirmation to avoid implementing its flow.
- **Reasons:** The selected flow limits account-enumeration signals, uses the documented Supabase token-hash exchange and keeps redirects local without modifying project configuration.
- **Consequences:** The isolated Supabase email template must include the generated state and be tested. Confirmation must be opened in the original browser within one hour; cross-device links need a separate recovery design. A generic response may be shown when signup or delivery failed; users need a sign-in/support recovery path. This does not prevent direct Auth requests from bypassing app validation and readiness checks, or eliminate timing side channels.

## ADR-029 — Narrow exception for initial CSV dataset ingestion

- **Status:** Accepted direction for Phase 1; contract and synthetic fixtures only. Upload, promotion, cleanup and hosted behavior are not implemented or verified.
- **Context:** ADR-011 requires sensitive demo mutations to be simulated. Independent workspaces need an explicitly confirmed initial business dataset for the read workflow. The user approved actual initial ingestion under this narrow exception.
- **Decision:** Permit a fixed server-controlled operation to ingest the three versioned CSV projections into an empty workspace after an authorized administrator reviews and confirms the validated fingerprint-bound preview. Require active membership, `workspace.manage`, current applicable data-read permissions for preview, 24-hour database-time expiry, workspace locking, reauthorization at promotion, idempotency and an atomic data/metadata/history/audit commit. Delete uploaded original bytes and duplicate raw staging after success; retain safe import metadata, fingerprints, filenames, sizes, validation summaries, counts and audit. Failed or abandoned raw staging is temporary and must be removed by authorized expiry cleanup. Import metadata has no automatically assumed 90-day retention.
- **Alternatives:** Simulate ingestion and leave the read workflow without user data; allow browser/database writes or arbitrary generated SQL; reuse the administrator CLI as a public endpoint; allow replacement or broad business mutations under the exception.
- **Reasons:** An explicit, bounded initial ingest enables the approved multi-business journey while preserving workspace isolation, accountable confirmation and transactional integrity.
- **Consequences:** This is not an exception for dataset replacement, versioning or unrelated sensitive business mutations; ADR-011's simulation requirements continue to apply to those operations. Implementation needs a new migration, fixed server handlers, permission and audit tests, cleanup and an isolated Supabase rehearsal. Storage/runtime limits, `paid_at` semantics, payment currency, import-metadata retention and cleanup scheduling remain unresolved. The administrator importer remains separate and unchanged. See [CSV contract](CSV_UPLOAD_SPEC.md).
