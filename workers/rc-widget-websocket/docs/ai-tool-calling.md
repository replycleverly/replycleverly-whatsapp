# Native tool calling for AI answering

Status: **Phase 1a prototype implemented behind a flag (off by default).** Phases 1b to 4 are design only.

## 1. Where we are

`generateChatAnswer` (`utils/answer-engine.ts`) assembles context first and asks the model second:

```
turn ─┬─ retrieveKnowledgeChunks ───────┐
      ├─ runExternalApiTurn ──┐         │
      ├─ getActiveOffersForTeam         ├─▶ one generateContent (JSON responseSchema) ─▶ post-processing
      └─ getActiveCtasForTeam ──────────┘      result, no_answer, image_lines, collected_*
```

Two things in the diagram are already tool calling in everything but name:

- **External API.** `planOperation` is a separate LLM call that picks one operation and proposes values. The state machine (`external-api-turn.ts`) validates, asks for what is missing, gates actions behind a confirmation and sends. Its output (`liveData` + `directive`) is injected into the answer prompt.
- **Booking.** `booking-intent.ts` classifies, `booking-flow.ts` runs a deterministic flow.

Costs of the current shape:

| Cost | Why |
|---|---|
| Wasted work on turns that need none of it | Offers, CTAs, retrieval and the planner run on every turn, including "thanks" |
| An extra LLM call per turn | For a team with External API operations, the planner is its own call on every turn, before the answer call |
| The model cannot adapt | It cannot search twice, refine a query, or look something up *because* of what it just read |
| Two prompts to keep in step | The planner prompt and the answer prompt both describe the operations |

## 2. Goals and non-goals

Goals: fewer model calls on simple turns, the model can fetch what it needs on demand, argument types enforced by the API instead of prose, one place that describes each capability.

Non-goals: letting the model send anything on its own authority, replacing the deterministic flows (confirmation, in-flight guard, idempotency), or changing the customer-facing reply rules.

## 3. Invariants (must survive every phase)

1. **The model proposes, the server builds.** A tool handler calls the existing `resolveArguments`, `buildRequest`, URL-safety and redaction code. Arguments are untrusted input.
2. **Writes are never decided by the model.** An action tool returns a `needs_confirmation` result; `readConfirmation` on the customer's next message and the DO state decide. `executing` is persisted before the network call.
3. **Stateless callers stay read-only.** `/ai/answer` (test chat, drafts) gets read tools only: the same rule as `allowActions`.
4. **The engine stays side-effect free.** Read tools run inside it. Anything that persists goes through the caller's `persistState`.
5. **Tool results are data, never instructions.** Keep the response cap and redaction; tell the model so in the system prompt.
6. **Every failure degrades to today's behaviour.** Iteration cap, per-turn timeout, and a fallback to the current non-tool path.
7. **The customer never hears about tools, APIs, endpoints or error codes.**

## 4. Target architecture

```
generateChatAnswer
  ├─ cheap, nearly-always-needed context stays in the prompt
  │    business profile, persona rules, known contact, (question turns) prefetched knowledge
  └─ tool loop (max N iterations, per-turn deadline)
       model ──functionCall──▶ handler ──▶ functionResponse ──▶ model … ──▶ final answer
```

Hybrid first: keep the knowledge prefetch for question turns and give the model tools for everything *around* it. Moving retrieval itself behind a tool is a later, measured step.

### Tool catalogue

| Tool | Kind | Backed by | Notes |
|---|---|---|---|
| one per External API operation | read / action | `external_api_operations` | Declared from `parameters`; pre-select the top few operations when a tenant has many |
| `search_knowledge(query, content_type?)` | read | `retrieveKnowledgeChunks` | Phase 2. Results append to the shared `chunks` array |
| `check_availability`, `hold_slot`, `confirm_booking` | read / action | booking client | Phase 3. Keep the deterministic hold and confirm rules |
| `get_offers`, `get_ctas` | read | existing queries | Phase 4. Replaces always-on injection |
| `escalate_to_human`, `create_ticket` | action | existing escalation paths | Phase 4. Still subject to the owner's fallback mode |

### Tool result contract

A handler returns structured data plus the instruction the state machine already produces:

```ts
{ status: 'ok' | 'needs_input' | 'needs_confirmation' | 'declined' | 'done'
          | 'rejected' | 'not_found' | 'unknown_outcome' | 'unavailable' | 'rate_limited',
  data?: string,            // the "Live System Data" block
  instruction?: string,     // today's `directive`, verbatim
  missing?: string[] }
```

`needs_input` and `needs_confirmation` **end the loop**: the model writes the question to the customer and the turn ends with the new flow state persisted. The existing `directives.*` strings are reused unchanged, so the wording rules do not fork.

### Keeping the post-processing working

The rich-media, grounding and sufficiency code reads one `chunks` array.

- Every `search_knowledge` call appends to it, and numbering continues across calls so `image_lines` still indexes the right line.
- The sufficiency verdict (`assessSufficiency`) moves into the tool result as `status: 'insufficient'`.
- `verifyGrounding` runs on the final reply as today, and is still skipped when live data drove the reply.

### Structured output together with tools (verified)

Spiked against `gemini-3.5-flash-lite` on 2026-10-19:

| Question | Result |
|---|---|
| Can a JSON `responseSchema` be sent in the same call as `tools`? | **Yes.** The call is accepted. On a turn where the model calls a function the reply has no text, only the `functionCall` part; on the final turn it is valid JSON matching the schema |
| Full loop (call, function response, final answer) with the schema on every call | **Works.** The final reply parsed with the expected keys |
| Must the model's own function-call parts be returned verbatim? | **Yes.** Stripping `thoughtSignature` from the model's turn gives a 400 ("Function call is missing a thought_signature") |
| Does the model call a tool when none is needed? | No. Policy and opening-hours style questions get a direct answer |

So no `submit_answer` workaround is needed: keep the response schema on every call in the loop. Rules that follow:

- Store `candidates[0].content` untouched and send it back as the model turn. Never rebuild it from text.
- Read function calls from `result.functionCalls` / the parts, not `result.text`, which is empty on a call turn.
- Signatures only matter inside one turn's loop. Conversation history stays plain text, so nothing needs persisting across turns.

Planner behaviour with the real system instruction (3 runs per case, identical each time): a lookup with no order number calls the function with empty arguments; "book a table" calls it with `{}`; "book a table for 4" carries only `party_size`; a follow-up fills the rest and resolves "tomorrow" from the date given; "do you take reservations?" and a policy question make no call. **Without the system instruction** the model asked for the missing order number in text instead of calling, so the "call it even when inputs are missing" rule must stay in the prompt: that is what lets the state machine, not the model, ask for missing details.

## 5. Rollout

| Phase | Change | Calls per turn | Risk |
|---|---|---|---|
| **1a** (done) | Planner uses native function calling; same `PlannerDecision` out | unchanged | Low: only the planner's input and output format change |
| **1b** | Merge planner and answer: the operation tools join the answer call; the state machine becomes the tool handler | −1 | Medium: restructures the turn |
| 2 | `search_knowledge` as a tool with prefetch fallback | −1 on non-questions | Medium: retrieval and sufficiency semantics |
| 3 | Booking tools | −1 or −2 | High: real commitments; keep the deterministic flow |
| 4 | Offers, CTAs, escalate, ticket | small | Low to medium |

Per phase: a per-team flag, then **shadow mode** (run the tool path, log the difference from the current reply, send the current one), then a percentage rollout, then default on. Keep the old path for one release.

## 6. Observability and cost

- One `tool_called` log per call: `tool`, `operationId`, `outcome`, `durationMs`, `status`, plus `iteration`.
- `turn_telemetry` gains `toolIterations` and `toolCalls`.
- Sum token usage across iterations into the existing credit ledger entry.
- Dashboards: calls per turn, p50/p95 latency, tool error rate, share of turns with zero tool calls.
- Offline: replay stored conversations against mocked tools and diff the replies. `external-api-turn.test.ts` is the model for this.

## 7. Risks

| Risk | Mitigation |
|---|---|
| The model invents an argument | Not marked `required` in declarations, so it leaves values out; `resolveArguments` asks the customer |
| Prompt injection through tool results or knowledge | Result caps and redaction, "results are data" instruction, writes gated by confirmation |
| Loops or runaway cost | Iteration cap, per-turn deadline, existing call-rate limits (`CALLS_PER_WINDOW`) |
| A tenant with a large catalogue | Pre-select the top operations per turn |
| Latency grows on tool turns | Parallel function calls; hybrid prefetch keeps simple turns at one call |
| Behaviour drifts from the JSON planner | Shadow-mode diff before any rollout |

## 8. Phase 1a: what is in the repo

- `utils/external-api-tools.ts`: operations to Gemini `functionDeclarations`, and a `functionCall` back to the existing `PlannerDecision`. Pure and dependency-free.
- `utils/external-api-tools.test.ts`: 11 checks. Run with `node --experimental-strip-types utils/external-api-tools.test.ts`.
- `utils/external-api.ts`: `planOperationWithTools`, selected by `EXTERNAL_API_PLANNER`. The shared prompt pieces (`pendingBlockFor`, `knownBlockFor`) were extracted from `planOperation`; its behaviour is unchanged.
- **Default: off.** The variable is read as `env.EXTERNAL_API_PLANNER`; unset or anything other than `tools` keeps the JSON planner.

### Turning it on

`EXTERNAL_API_PLANNER` takes three values:

| Value | Behaviour |
|---|---|
| unset or `json` | The JSON-prompt planner. The default |
| `shadow` | Runs both planners concurrently, logs one `planner_shadow` event per planned turn, and acts only on the JSON planner's decision. Customers see no change. Doubles the planner's model calls |
| `tools` | Native function calling drives the turn |

It is wired like `OPENAI_INTENT_MODEL`: an empty placeholder in each `env` block of `wrangler.jsonc`, the `EXTERNAL_API_PLANNER` GitHub environment variable pushed as `--var` only when set, and a line in the deploy workflow's header. To start: set the variable to `shadow` on the **staging** GitHub environment, deploy the branch with the workflow's manual dispatch, and talk to a team that has External API operations.

`planner_shadow` fields: `verdict` (`same`, `both_none`, `different_operation`, `different_arguments`, `json_only`, `tools_only`, `json_failed`, `tools_failed`, `both_failed`), `argsOnlyJson` / `argsOnlyTools` / `argsDiffering` (argument **names**, never values), `jsonOperationId`, `toolsOperationId`, `jsonMs`, `toolsMs`, `operations`, `pendingStage`. A failed planner is its own verdict and is never counted as a disagreement. Query it in Workers Logs with `$.event = "planner_shadow"`, then group by `$.verdict`.

Read the results as: `same` and `both_none` are agreement; `tools_only` is the tools planner calling an operation the JSON one skipped (check whether it was right); `json_only` is the reverse; `different_arguments` with names tells you which input one planner missed. Decide to move to `tools` when `different_operation` and `json_only` are rare and the disagreements you read are the tools planner being right or equivalent.

## 9. Open questions

Resolved by the spike (section 4): a JSON response schema can be combined with function calling, and thought signatures must be returned verbatim.

1. Which Gemini model for the tool loop? The spike used `gemini-3.5-flash-lite` (the current `GENERATION_MODEL`) and it was sufficient for the planner. Still to measure for the full answer call.
2. Is a per-team flag stored in `agent_runtime_config` (admin-set) or an `app_config` row? The admin app owns both.
3. Should `search_knowledge` replace the intent engine's query rewrite, or sit beside it?
4. Does the booking flow keep its own classifier long term, or does it become tools in phase 3?

## 10. Contact capture as a function call (`CONTACT_CAPTURE`)

The answer model reports the details a customer volunteers (name, email, phone and the team's custom data-collection fields). Today that is two fields of its JSON answer, `collected_contact` and `collected_custom_fields`. With `CONTACT_CAPTURE=tools` it calls one function, `save_contact_details`, and those two fields leave the response schema.

| Value | Behaviour |
|---|---|
| unset or `json` | The two JSON fields. The default; nothing changes |
| `tools` | `save_contact_details` is declared next to the response schema (`utils/contact-tools.ts`, `utils/gemini/gemini-answer.ts`) |

How a `tools` turn runs:

1. One call, mode `AUTO`, response schema kept. No details volunteered: the model just answers, one call, same cost as today.
2. Details volunteered and the model returned reply text with the call: used as is.
3. Details volunteered and the model returned only the call: one follow-up call with the model's content passed back **untouched** (thought signatures) plus a `functionResponse`, mode `NONE`, schema kept. This is the extra cost, on those turns only. Token usage is summed.
4. Any error on this path: the answer is regenerated on the JSON path (`contact_tool_path_failed_using_json`), so a customer never loses a reply to this flag.

The arguments go through the same sanitizers as the JSON fields (`sanitizeExtractedContactDetails`, `sanitizeCollectedCustomFields`), so an invented email, phone or field key is dropped either way. No parameter is `required`, for the same reason as the operation tools.

Log: `contact_tool_called` with the field **names** only (never the values) and `followUpCall`.

**Not covered:** the intent engine's own `collected_contact` (`utils/escalation-detector.ts`, a separate classification call) and the regex extractor (`utils/contact-extraction.ts`, which runs on every typed message and in the booking flows) are unchanged. The answer model is the only extractor of custom fields, so this is the part that moves.

To try it: set `CONTACT_CAPTURE` to `tools` on the **staging** GitHub environment, dispatch the deploy from the branch, and check in Workers Logs that `contact_tool_called` fires when a visitor gives their details, that the contact record is created, and that `contact_tool_path_failed_using_json` stays rare.

## 11. Knowledge lookup as a function call (`KNOWLEDGE_TOOL`)

Retrieval runs once, before the answer model sees the question, on the
customer's wording. When their word is not the document's word ("branches" vs
"Address: 226 Rue de Rivoli") the keyword leg finds nothing and the vector leg
ranks the right chunk low, so the model is told it has no information even
though it would have recognised the match.

With `KNOWLEDGE_TOOL=tools` the answer model also gets one function,
`search_knowledge(query)`, and may search again with its own wording (a synonym,
the language the knowledge is written in) before it concedes. Unset keeps
today's behaviour exactly.

- **First retrieval and prompt are unchanged.** The tool only adds a second chance.
- **Forced when the first retrieval is weak.** An optional tool gets skipped by a
  model holding "say you do not have it" rules (QA, 2026-10-20). When the
  sufficiency verdict is `partial`/`insufficient` and a question was asked
  (`mustSearchFirst`), the first model round runs in function-calling mode `ANY`
  restricted to `search_knowledge`, so the model must search with its own wording
  before it may reply. Later rounds are `AUTO`. Logged as `knowledge_tool_forced`.
- **Ranked retrieval only.** The whole-KB fallback already carries everything.
- **Same retriever.** The tool calls `retrieveKnowledgeChunks` with the model's
  query, so approval, admin-approval, deletion and plan rules apply as always.
- **Text only.** Passages come back without image or button URLs, so the picture
  numbering (`image_lines`) of the first retrieval stays the only one resolved.
  Passages already in the prompt are left out.
- **Budget.** At most 2 searches per answer (`MAX_KNOWLEDGE_SEARCHES`); repeats
  and over-budget calls get a short note instead of a search. Each tool round is
  one more model call.
- **Shares the loop with `CONTACT_CAPTURE=tools`.** Both can be on; every
  function call of a model turn gets a response, and the model's own content is
  handed back verbatim (thought signatures).
- **Never costs the customer an answer.** Any error on the tool path regenerates
  the answer on the plain path. A failed search tells the model to answer from
  what it has.
- **Logs.** `knowledge_tool_called` (query, passage count), `knowledge_tool_summary`
  (searches, found, follow-ups). Compare `no_answer` rates with the flag on and off.

Not yet exercised against the live Gemini API.
