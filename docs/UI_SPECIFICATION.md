# NovaMart application interface specification

The local `/register` page accepts email and matching passwords and shows pending, generic confirmation and error states. It relies on server-checked registration readiness and atomic database provisioning; no hosted sign-up claim is made. CSV upload and dataset selection remain unimplemented.

**Status: dashboard intent, execution history and read-only results implemented locally; the wider product design remains planned.** This describes the intended business application across later vertical slices; it is not a commitment that every view, action, API or dataset capability exists in the first slice. The [first vertical slice](FIRST_SLICE.md) uses truthful unavailable states for capabilities not yet implemented. Business records and tasks are primary; natural-language intent is a way to operate the application, not a chat transcript or a substitute for application state.

## Application shell and navigation

- The current header shows the page breadcrumb without an unimplemented account or workspace switcher. Per [ADR-021](DECISIONS.md#adr-021--focused-dashboard-presentation), the current dashboard omits the demo clock, badge and coverage. The configured business clock and data provenance remain separate execution requirements; the active workspace will be determined server-side when authorization exists.
- A responsive sidebar provides Overview, Orders, Products, Customers, Payments, Inventory, Shipments, Execution History and Settings. Show labels and accessible icons, selected section and keyboard focus; collapse into accessible navigation on narrow screens. Navigation entries for capabilities not yet built are explicitly unavailable, or omitted until delivered; never show placeholder data as live.
- The main area has a page title, contextual filters or actions, a consistent natural-language objective input, content and status messages. Use normal page navigation and direct links to business records where permitted. Do not imply a dashboard, charts, approval controls or exports exist until backed by working authorized services.

## Main dashboard, overview and analytics

The eventual overview gives business users an entry point to real operational summaries, relevant exception queues and recent activity, with date range, currency, data source, calculation definitions and last-updated time visible. Orders, payments, inventory, customers and products link to their respective operational views. Analytics and reports provide authorized filters, accessible tables, and charts only when supported by the data and an implemented calculation; provide text/table equivalents. Avoid payment-failure causes, refund timing and net-revenue claims unsupported by [dataset assessment](DATASET.md). Exports and reports require a separately authorized implementation. Empty, loading, unavailable and permission-denied views must be distinct.

## Objective input and interpretation

Place the natural-language objective field in the application shell or appropriate business context for authorized analysts/admins; viewers cannot submit intents. Include an explicit submit control, 500-character limit for the first slice, example supported phrase and clear scope. Do not present the feature as a general-purpose assistant. On submit, show actual progress while the synchronous server request is running; do not fabricate intermediate states or success. The proposed first interpreter supports a bounded set of phrases for orders with pending payments; unsupported or ambiguous input asks for clarification. For “pending orders,” ask whether the user means orders in processing or orders with pending payments; do not silently equate the two.

Present the returned interpretation as a concise business summary: **orders with pending payments**, date range, approved `Asia/Kolkata` business timezone and source. The seven dates include the configured business date; display start through the day before `endExclusive`. Make it clear that the criterion is payment status, while the result table displays the separate order status. Users may revise and resubmit with a new request; no raw model text or hidden reasoning is required.

## Workflow preview, validation and permissions

For future multi-step workflows, display each proposed registered action, affected scope, parameters, dependencies, risk and expected effect before any required approval. Show validation and permission outcomes in plain language, distinguish pending from denied, and show why execution cannot continue without exposing sensitive policies. The server owns validation and permission decisions; visual badges are never authorization. For the first read-only slice, use the interpretation and actual returned status as the available summary; the synchronous API does not promise a separate pre-execution preview or validation endpoint. Do not invent live step-progress data when the API has not returned it.

A future sensitive demo action presents a precise simulation preview and an explicit confirmation/approval control only to an authorized approver when a separately specified flow exists. Explain scope, expiry and consequences; any changed plan needs fresh approval. Sensitive demo actions are simulations, never live refunds or other real mutations.

## Execution progress, results and business tables

Display only server-reported workflow/step states from [workflow execution](WORKFLOW_EXECUTION.md). Distinguish received/running/verifying, succeeded, needs clarification, denied, failed and outcome unknown; partially succeeded must identify verified completed steps and stopped steps without claiming rollback. A pending network request may show an indeterminate spinner. Provide accessible status announcements without moving focus unexpectedly.

The first-slice results table shows order ID, order date, **order status**, order total and order currency, payment status, and customer name only when permitted. It shows matching-order counts. Payment amounts and totals are withheld because the source does not establish their currency. Display inclusive date range, timezone, sources, verification status, loaded count and whether more results remain. Use the protected cursor to load subsequent pages, reauthorizing each page; no silent truncation or fabricated total. Explain that results can change between pages. Provide zero-results, loading and error states. Tables must use semantic headers, sufficient contrast and responsive overflow; format order money without loss of precision. The result is business data retrieved by the application, not model-generated prose.

## Execution history and workflow details

Execution history lists permitted sanitized metadata in the active workspace with action label, status, created/updated times and safe summary, newest first with pagination. Analysts see their own and permitted shared history, viewers see workspace-visible history, and admins can access workspace-wide history and audit. Only the owner sees their original request; shared/admin history lists contain no other actor’s request, customer details or result rows. A workflow detail view shows the permitted action, range when available, current state and verification; show step attempts, permission/validation details or approval information only when an authorized API actually provides those fields. Admins may see workspace-wide sanitized metadata, but cannot read other actors' result rows merely by being admin. After reload, use execution list/detail to recover persisted status and the authorized owner's freshly queried first page without the idempotency key. If access is revoked, stop displaying newly fetched data and show an appropriate access state.

## Errors, recovery and accessibility

- Invalid input: identify the field and preserve editable input; ambiguous intent presents a clarification and does not execute.
- Unauthenticated or expired session: offer sign-in; denied or unavailable resource: explain lack of access without revealing another actor's data.
- Rate limit or temporary failure: show safe retry guidance and correlation ID. Reuse the same idempotency key only for the same submission; a changed objective gets a new key.
- Verification or audit failure: show failure, never a successful result. A timeout with uncertain side effects is `outcome_unknown`; do not offer automatic mutation retry. For future partial completion, explain what completed and that follow-on actions stopped; recovery is explicit and authorized.
- Empty results: state the applied filter and date range, not an error. Loading, stale data, offline state and disabled capabilities must have distinct messages.

Use semantic landmarks, labels, keyboard access, visible focus, contrast, non-color-only status cues, screen-reader announcements, and reduced-motion support. Avoid storing secrets or raw prompts in URLs, logs or persisted browser history. The application must remain usable on mobile and support navigation without relying on a pointer. Test these behaviors with real browser flows when implemented.

## Current implementation

The overview submits the supported intent and loads permitted recent activity. History and execution details support reload recovery; results show clock mode, date range, import coverage when available, exact totals and a filter for the current page. Unsupported business navigation and analytics remain unavailable. Password sign-in and the complete authenticated path remain unverified against a real Supabase project; see [README](../README.md).

Commerce analysis presents a plan before a separate **Approve and run analysis** action. Completed executions show the approved actions, result tables and bounded revenue comparisons, and are reachable from execution history after reload. Failed runs clearly state that no partial results were saved. An interrupted request directs the user to history before retrying. This behavior is implemented locally; genuine provider and hosted end-to-end verification are pending.
