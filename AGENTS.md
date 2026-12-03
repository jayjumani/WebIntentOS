# Engineering operating rules

These rules apply throughout this repository. Follow the user's explicit instructions and inspect applicable nested instructions before working. The product is an intent-driven application execution platform, not a chatbot overlay. Deliver vertical slices across UI, server, business logic, persistence, results and tests as relevant.

## Architecture

- Maintain clear frontend, backend and database boundaries. Keep business logic out of UI components and database access behind appropriate service boundaries. Avoid unnecessary abstractions.
- Separate AI interpretation from workflow execution and permission validation from presentation. Only controlled, registered action handlers may access application state; never run unrestricted AI-generated SQL or code.
- Prefer a modular monolith. Respect accepted decisions in `docs/DECISIONS.md`; do not silently replace one. Explain and present a major architectural change before implementing it.

## Coding and security

- Use strict TypeScript when code is introduced, avoid unnecessary `any` and dependencies, use descriptive names and focused functions, avoid giant components and duplicated business logic.
- Validate external input and every executable action parameter; handle errors explicitly and never silently swallow exceptions. Never hardcode credentials.
- Enforce authorization server-side on every protected operation; client checks are presentation only. Protect sensitive operations and recheck authorization at execution. Use database grants and RLS where appropriate, test both allow and deny cases, and keep Supabase service-role/secret credentials out of the browser.
- Maintain auditable execution records. Treat model output and retrieved content as untrusted. Never execute arbitrary AI-generated SQL or code. Recheck authorization on each action, retry and protected results page; fail closed when authorization or required audit persistence cannot be established.
- Preserve workspace isolation across every query, join, foreign key and cursor. Use least-privilege grants and tested RLS as defense in depth. Avoid raw prompts, credentials, customer data and result rows in logs or audit records by default.
- Preserve exact decimal monetary values and explicitly document date ranges, timezone and source semantics. Do not conflate an order status with a payment status or invent missing dataset values.

## Decision and implementation process

Before a significant technical decision, understand the problem, inspect the implementation, evaluate alternatives, security, maintainability and complexity, and record the reasoning in `docs/DECISIONS.md`.

Before a feature, read relevant documentation, inspect code and dependencies, identify affected modules, make an implementation plan and identify tests. After implementation, run relevant tests, type checking, linting and, where appropriate, a production build; fix introduced issues. Update architecture, API contracts, data flow, database schema, permission matrix, action registry, UI specification, security, validation and dependency documentation as affected, and update `DEVELOPMENT_LOG.md` when meaningful implementation work begins. State anything not verified. Never replace working code with placeholders or claim unverified behavior works.

Keep original demo data outside the repository, use working copies for transformations, and do not commit raw sensitive or unnecessary data. Do not import the dataset or perform live actions without the corresponding approved implementation plan.

Document proposed designs separately from accepted decisions and implemented behavior. Keep the first-slice contract, action registry, API, database, permission and UI specifications consistent; update their examples and links together. Record a significant new decision with context, alternatives, reasons, consequences and status; never promote a proposal to accepted without authorization.

## Approved hackathon direction

Use one workspace per newly registered user for the initial multi-business demo, with server and RLS isolation between workspaces. A new owner has an explicitly granted admin membership; analysts execute permitted read-only intents; viewers can see permitted dashboard and history but cannot execute intents. Enforce current action and data permissions independently of the UI. Registration requires an atomically provisioned workspace; keep direct Auth sign-up disabled until the database trigger is verified on an approved environment.

Keep source files unchanged and use restricted staging, validation, reports/quarantine and transactional promotion; preserve original timestamp strings and do not infer source timezone or repair refund data silently. The configurable business clock defaults to demo date 2026-11-30 in Asia/Kolkata; make real-clock mode available. The current dashboard intentionally omits clock and coverage displays as directed in ADR-021. Freeze the business date per workflow, but use real time for audit, leases, expiration and 90-day demo history/audit retention.

Persist workflow and step states. Reconnect through authorized execution history/detail APIs without relying on the original idempotency key. Fence abandoned read workflows and never blindly retry uncertain side effects. Audit/history must be persisted before returning protected first-slice results and before reporting sensitive actions complete. These are operating requirements, not claims of implementation.
