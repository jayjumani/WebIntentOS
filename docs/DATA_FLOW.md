# Data flow and execution lifecycle

The first-slice API, schema and fixed workflow are implemented locally, with hosted integration unverified. Registration and dataset metadata are newly implemented locally; CSV upload is still a proposal. The sequence below includes planned stages and is not a claim that every stage exists. See [first slice](FIRST_SLICE.md) and [CSV upload design](CSV_UPLOAD_SPEC.md).

```mermaid
sequenceDiagram
 actor U as User
 participant UI as Frontend
 participant API as Server API
 participant I as Interpreter
 participant V as Planner and validator
 participant P as Permission service
 participant E as Execution coordinator
 participant H as Registered action handler
 participant DB as Database / application API
 participant A as Audit store
 U->>UI: Natural-language objective
 UI->>API: Intent request + session
 API->>API: Authenticate, validate and assign correlation ID
 API->>I: Minimized request + allowed catalog
 I-->>API: Structured intent or clarification
 API->>V: Build and validate workflow
 V-->>API: Validated proposal or errors
 API->>P: Check actor, scope and action permissions
 P-->>API: Allow / deny
 API-->>UI: Preview, clarification or denial
 opt Sensitive simulated action
 UI->>API: Explicit approval for exact proposal
 API->>P: Recheck identity, authorization, approval and state
 end
 API->>E: Execute validated proposal
 E->>A: Record attempt and decisions
 E->>H: Typed registered action and trusted context
 H->>DB: Scoped deterministic operation
 DB-->>H: Result
 H-->>E: Result and verification target
 E->>DB: Verify postcondition
 E->>A: Record outcome and verification
 E-->>API: Result or safe failure
 API-->>UI: Status, sources, result or recovery
```

## Boundaries and data

1. **UI → API:** First-slice `POST /api/workflows` body: `{ "text": "..." }`. The server derives actor/session from validated authentication, not from user-provided IDs. Enforce size, rate and schema limits; view context is untrusted. Avoid logging raw intent by default.
2. **API → interpretation:** Send only necessary text, allowed operation descriptions and scoped, non-sensitive context; do not send credentials. For the first slice, the interpreter returns a typed pending-payment intent or asks whether “pending orders” means processing orders or orders with pending payments; there is no pending order status in the dataset. Validate all provider output as untrusted data, including unsupported actions, ambiguity and limits.
3. **Planning → validation:** The first-slice workflow contains the versioned `orders.list_pending_payment` action with the validated dates and bounded page size. Check schema, catalog membership/version, parameter bounds, dependency cycles, scope, risk and allowed result size. Deterministic services define calculations and query semantics. No model-generated executable SQL/code.
4. **Authorization:** Trusted actor identity, tenant/resource scope, action and server-held policy produce an allow/deny decision. Check each action before running and again after approval; UI checks are advisory. Database grants and RLS provide defense in depth. Exposed data must also be constrained for reads and exports.
5. **Preview and approval:** Proposed response `{ "workflowId": "...", "status": "awaiting_approval", "preview": { "action": "...", "scope": "...", "effects": "..." } }`. Bind approval to actor, exact immutable workflow/parameters, scope and expiry; changing these invalidates it. Recheck permissions and preconditions at execution. An approval is not a substitute for authorization. The demo simulates sensitive writes except initial CSV ingestion under ADR-029; seed approvals are examples only.
6. **Execution → handlers:** Coordinator passes validated parameters and trusted authorization context to a registered handler. Handlers use parameterized, deterministic application services/queries within permitted scope. The first-slice response includes scoped `rows`, `nextCursor`, a `source` and a `verification` status; errors expose a safe code, correlation ID and actionable recovery without secrets. The concrete shape is defined in [API contracts](API_CONTRACTS.md).
7. **State and audit:** Handler results are verified by an independent read or domain postcondition as appropriate; an attempted write is not proof of success. Store a minimal, access-controlled audit trail of actor, correlation/workflow/step IDs, action version, decision, timestamps, result and verification, with sensitive fields redacted. Persist workflow/step states and audit before read success; use the approved 90-day demo audit/history retention and transactional guarantees in the workflow specification. UI state and raw interpretation may be transient; approved plans, execution states and audit evidence need persistence if durable recovery is required. The first read slice now persists restricted workflow, step, attempt and audit records; see [database schema](DATABASE_SCHEMA.md).

## Status and failure paths

```mermaid
flowchart LR
 R[received] --> I[interpreting]
 I --> C[needs clarification]
 C --> I
 I --> V[validating]
 V --> D[denied or invalid]
 V --> P[ready / preview]
 P --> A[awaiting approval]
 A --> X[executing]
 P --> X
 A --> Z[cancelled / expired]
 X --> Q[verifying]
 Q --> S[succeeded]
 X --> F[failed]
 Q --> F
 F --> T[reconcile / safe retry / manual recovery]
```

These are conceptual states, not a committed schema. Input/provider timeout or invalid output results in a safe error or clarification; denied permission ends execution. Failure before a side effect may be safely retried when the operation permits it. A timeout after a possible side effect has an **unknown outcome**: inspect authoritative state and idempotency evidence before retrying. A verification mismatch is failure or unresolved, never success. Record failed attempts and approval decisions, and avoid retrying destructive actions automatically. Concurrency, partial completion, compensation, approval expiry and durable scheduling require explicit design and tests in the relevant slice.

## Concrete first-slice flow

[First-slice specification](FIRST_SLICE.md) defines the proposed endpoint, typed intent, single-step plan, database query, scope, page access, history, audit and test cases. [Workflow execution specification](WORKFLOW_EXECUTION.md) defines the distinct workflow and step states, timeouts, retries, partial success and unknown-outcome handling. The first read-only path is implemented locally; hosted integration and retention cleanup remain unverified or incomplete.

The integration details live in [API contracts](API_CONTRACTS.md), [database schema](DATABASE_SCHEMA.md), [permission matrix](PERMISSION_MATRIX.md), [action registry](ACTION_REGISTRY.md) and [UI specification](UI_SPECIFICATION.md).

On reconnect, the authenticated actor uses `GET /api/executions` and `GET /api/executions/{id}`; an authorized owner can retrieve a fresh first results page without the submission idempotency key. Clock mode and the configured business date are frozen in the workflow; actual audit and recovery timestamps use the real clock.
