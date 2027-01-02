---
name: chat-session-streaming-backend
description: Implement and debug backend SSE chat streaming behavior in this repository. Use when requests mention /chat/stream or /chat/stream/cancel protocol, DTO validation, provider forwarding, assistant accumulation, cooperative cancellation, session model binding, or stream-end persistence semantics.
---

# Chat Session Streaming Backend

## Scope

- `apps/backend/src/modules/chat/controllers/chat.controller.ts`
- `apps/backend/src/modules/chat/controllers/chat.controller.spec.ts`
- `apps/backend/src/modules/chat/services/chat.services.ts`
- `apps/backend/src/modules/chat/services/chat.services.spec.ts`
- `apps/backend/src/modules/chat/utils/chat-compress.ts`
- `apps/backend/src/modules/chat/utils/chat-compress.spec.ts`
- `apps/backend/src/common/utils/file-block-sanitize.ts`
- `apps/backend/src/modules/session/controllers/session.controller.ts`
- `apps/backend/src/modules/chat/dtos/chat.dto.ts`
- `apps/backend/src/modules/chat/utils/active-stream-registry.ts`
- `apps/backend/src/modules/chat/utils/assistant-sse.ts`
- `apps/backend/src/modules/chat/utils/assistant-sse.spec.ts`
- `apps/backend/src/modules/chat/utils/chat-stream-events.ts`
- `apps/backend/src/modules/session/services/session.service.ts`
- session/message persistence paths used by chat flow

## Project Conventions

- Load [project-js-fullstack-conventions](../project-js-fullstack-conventions/SKILL.md) before coding.
- Prefer arrow functions for new local callbacks/closures where possible.
- Keep service logic explicit; do not split into extra indirection unless reused across multiple flows.

## Hard Rules

1. `/chat/stream` contract remains: `messages`, optional `sessionId`, optional `modelId`, optional `responseFormat`, optional `enableThinking`. `GET /chat/models` returns each model's `thinkingMode` (`optional` | `always` | `unsupported`) and `defaultThinking`.
2. Validate and normalize context before provider call; reject if last message is not user.
3. Persist one user message per request before opening provider stream. Resolve auth (provider key) before any DB write; if the requested model has no key, return 400 and do not mutate `Session.llmModelId`.
4. Forward provider SSE chunks as-is to client; frontend parser depends on shape compatibility. Accumulate content and reasoning separately through `assistant-sse` helpers; never merge reasoning into content.
5. Accumulate assistant text safely across partial SSE lines and flush the trailing line at stream end. Save once per finished stream.
6. Save the assistant message when either `content.trim()` or `reasoning.trim()` is non-empty. A reasoning-only answer is persisted with `content` as an empty string (Prisma `Message.content` is required). Only skip saving when both are empty.
7. Return `session-id` header on stream response.
8. Use a single `finalized` guard so end / error / client disconnect / cooperative cancel persist and close at most once. Error and end branches must not double-write.
9. After SSE headers are sent, report failures as `event: error` with `data: {"type":"chat-error","code","message"}`. Codes are `timeout` | `connection_closed` | `upstream_error` | `save_failed`. `save_failed` uses the explicit copy from `chat-stream-events.ts` and must be written while the SSE response is still open. If headers were not sent yet, return a classified JSON error instead.
10. An upstream HTTP 200 stream can still report failure in an SSE `data.error` frame (for example insufficient balance). Treat it as `upstream_error` after saving any generated content, rather than ending silently. `assistant-sse.upstreamErrorMessageFromFrame` extracts the message and must ignore our own `type: 'chat-error'` frames.
11. Only `res.on('close')` means the browser disconnected. Do not treat the upstream axios stream's `stream.on('aborted')` as a client stop: that is a model-side interruption and should flow through the error path, otherwise the client can hang without an error event.
12. Cooperative cancel: `POST /chat/stream/cancel` with `ChatStreamCancelDto` (`sessionId`), requires login, and only cancels an active stream owned by the same user. Unknown/already-finished streams are an idempotent success. Track in-flight streams in the shared `ActiveStreamRegistry` (provided/exported by `ChatModule`) keyed by `sessionId`, and set `cancelRequested` before `stream.destroy()` so a synchronous destroy error is not treated as an upstream failure.
13. Explicit model switching is allowed only when the session has no active stream:
    - Effective model priority on `/chat/stream`: `reqModel || boundModelId || undefined`; no bound-model mismatch 400.
    - A session with an active stream rejects a concurrent new stream (409/400) and `PUT /api/session/:id/model` rejects switching while streaming.
    - `PUT /api/session/:id/model` validates session owner and target model availability for the current user (platform key or user key), then updates `Session.llmModelId` and returns `SessionItemDto`.
    - Update `Session.llmModelId` only after `openProviderStream` succeeds; failed opens must not overwrite the previous binding.
14. Persist `Message.modelId` on `Role.ASSISTANT` rows (including quota-exhausted fallback notice) using the actual effective model; `Role.USER` rows keep `modelId = NULL`. Existing history is never rewritten. `editUserMessageId` / `regenerateAssistantMessageId` accept a new `modelId` + `enableThinking`, and `commitRewrite` updates `Session.llmModelId` in the same transaction.
15. Thinking is normalized from the single source of truth `resolveModelThinkingMode(provider, model)`:
    - `unsupported`: never send thinking fields, `max_tokens = 8192`.
    - `always`: force thinking on (ignore `enableThinking: false`); DashScope `max_tokens = 16384`, DeepSeek `max_tokens = 65536`.
    - `optional`: default on; on uses the same enabled params/tokens as `always`, off sends DashScope `enable_thinking: false` or DeepSeek `thinking: { type: 'disabled' }` with `max_tokens = 8192`. `LLM_MAX_TOKENS` still overrides `max_tokens`.
16. SSE usage:
    - `buildProviderChatBody` includes `stream_options: { include_usage: true }` by default; `LLM_INCLUDE_USAGE=false` disables it immediately at call time.
    - `openProviderStream` retries exactly once without `stream_options` only when upstream returns HTTP 400 and the error body contains `stream_options` or `include_usage`.
    - `assistant-sse` parses a trailing `usage` frame only when `prompt_tokens` and `completion_tokens` are both non-negative safe integers and at least one is `> 0`; invalid/missing frames keep `usage` undefined (`NULL` in DB) and never fail the stream.
    - Pass `sseState.usage ?? null` to `saveAssistantMsg` / `commitRewrite`; assistant rows persist `promptTokens` / `completionTokens`, user rows and no-usage history stay `NULL`.
17. Context summary authority:
    - `SessionService.findSessionForChat` returns `{ llmModelId, systemPrompt, contextSummary, summaryUpToMessageId }`.
    - When `contextSummary` is non-empty and `summaryUpToMessageId` is a positive integer, `chatStream` ignores client-sent pre-anchor history and queries DB messages with `id > summaryUpToMessageId` (`loadSummaryContextMessages`), then assembles `markdownSystemPrompt` → `effectiveSystemPrompt` → summary system message → post-anchor DB messages → current user turn, before applying the normal context budget.
    - For rewrites with an anchor after the summary anchor: edit queries `id > anchor && id < editedMessageId`, regenerate finds the latest prior USER prompt and queries `id > anchor && id < promptId`, then appends the current user content.
    - A rewrite whose `anchorId <= summaryUpToMessageId` does NOT inject the old summary; `commitRewrite` runs `session.updateMany({ where: { id, summaryUpToMessageId: { gte: anchorId } }, data: { contextSummary: null, summaryUpToMessageId: null } })` inside the same `$transaction` so a failure rolls back and keeps the summary.
18. `POST /api/chat/compress` (`ChatController`):
    - Validate session ownership first, then reserve the synchronous `ActiveStreamRegistry` placeholder entry before awaiting work and release it in `finally`; an existing active entry returns 409.
    - `ChatService.compressSessionSummary`: requires >= 6 persisted messages, keeps latest 4 (`newAnchorId = messages[len-5].id`), rejects `oldAnchorId >= newAnchorId`; incremental transcript includes old summary + messages `(oldAnchorId, newAnchorId]`; strips `<<<FILE` blocks to `[文件：name]` summaries and caps input at 40,000 chars (`chat-compress.ts`).
    - Provider request is non-streaming, disables optional thinking (`enable_thinking: false` / `thinking.type: 'disabled'`), caps `max_tokens <= 4096`, timeout 60s; stores only `choices[0].message.content` trimmed/truncated to 4,000 chars. Failures do not overwrite existing summary.
19. `PUT /api/session/:id/summary` (`SessionController`, `UpdateSessionSummaryDto.contextSummary`): `@MaxLength(4000)`; empty/null also clears `summaryUpToMessageId`; non-empty requires an existing anchor (`400` otherwise); streaming returns 409; missing session 400, cross-user 403.
20. Session/message DTOs expose `contextSummary`, `summaryUpToMessageId` on session items and `promptTokens`, `completionTokens` on message items. File protocol sanitization for compress/share lives in `src/common/utils/file-block-sanitize.ts`.

## Workflow

1. Validate DTO and normalize context budget:
   - keep all `system`
   - keep recent dialog
   - trim by max chars while preserving final user prompt
2. Resolve effective model:
   - read session binding when `sessionId` exists
   - reject if the session already has an active stream
   - pick `reqModel || boundModelId || undefined` (explicit request wins)
   - map model to provider/model pair and resolve provider key
3. Persist user message and ensure session existence (new sessions get the requested model; existing session binding is updated after the provider stream opens).
4. Open provider stream with correct headers, timeout, auth, and normalized thinking parameters.
5. In controller stream handlers:
   - register the stream in `activeStreams` and set SSE headers including `session-id`
   - on `data`: `res.write`, accumulate content/reasoning, and finish with `upstream_error` if an upstream error frame was seen
   - on `error`: ignore when `cancelRequested`; otherwise finish through the error path
   - on `end`: flush the line buffer, save, close response
   - on `res close`: finish via the disconnect path and destroy the upstream stream
6. In `finish`:
   - disconnect: save generated content best-effort, then stop (client cannot receive events)
   - error before headers: return classified JSON failure
   - otherwise save partial content, emit error events (including `save_failed`), then end
7. In `/chat/stream/cancel`:
   - look up `activeStreams` by trimmed `sessionId`
   - ignore entries owned by another user
   - remove the entry before awaiting cancel to avoid re-entry
   - cancel sets `cancelRequested`, destroys the upstream stream, then runs the normal save/finish path

## Frequent Regression Patterns

- Provider parser drift: backend forwarding changes break frontend `readStream`.
- Missing final line flush causes truncated assistant save.
- Saving only on non-empty `content` drops reasoning-only answers; saving both empty creates blank assistant messages.
- Duplicate assistant save from repeated end/error/disconnect/cancel handling.
- Treating a destroy-induced error during cooperative cancel as an upstream failure.
- Treating upstream `aborted` as a browser disconnect and skipping the error event.
- Swallowing an upstream HTTP 200 `data.error` frame or a `save_failed` event.
- Writing an error event after the response ended or after the client disconnected.
- `session-id` header not set in some error/success branches.
- New provider/model mapping bypasses active-stream concurrency guard or overwrites `Session.llmModelId` on failed auth/open.
- Assistant `Message.modelId` missing, wrong model recorded after switch/rewrite, or `USER` rows getting a `modelId`.
- Thinking parameters sent to `unsupported` models, forced-off for `always`, or mismatched `max_tokens` (for example 65536 when DeepSeek thinking is disabled).
- Sending `stream_options` when `LLM_INCLUDE_USAGE=false`, retrying it more than once or on non-400/unrelated errors, or failing the stream when usage is absent/invalid.
- Persisting fake zero usage, negative/fractional/unsafe token counts, or token counts on user messages.
- Resending client-sent pre-anchor history when a summary is active, or injecting the old summary for a rewrite whose anchor is at/before `summaryUpToMessageId`.
- Clearing summary/anchor outside the `commitRewrite` transaction (failed rewrite must keep the summary).
- Compress reusing an existing active stream entry, compressing fewer than 6 messages, advancing anchored messages (keeping fewer than 4), leaking `<<<FILE` raw content into the prompt, exceeding 40,000 input chars or 4,096 `max_tokens`, or overwriting the old summary on failure.
- `PUT /summary` accepting a non-empty summary without an anchor, skipping the streaming 409 check, or letting another user edit a session summary.

## Regression Checklist

- `session-id` header present for successful stream response.
- Assistant message persisted once when content or reasoning is non-empty.
- Reasoning-only answer saved with empty `content`; fully empty answer leaves no assistant message.
- Partial JSON lines do not crash accumulator.
- OpenAI-compatible and DashScope parsing remain valid.
- After headers are sent, stream failures produce a `chat-error` event instead of ending silently.
- Upstream `data.error` frames become visible failures, not silent completion.
- Cooperative cancel saves partial output and still delivers `save_failed` when needed.
- Cancel from another user does not stop the stream; cancel after completion returns success.
- Stream error path does not leave hanging response.
- Explicit model switch updates `Session.llmModelId`; switching or starting a concurrent stream while a stream is active returns clear 400/409.
- Failed switch due to missing key returns 400 without changing the previous `Session.llmModelId`.
- History keeps previous `Message.modelId`; new assistant messages store the effective model; `USER` rows keep `NULL`.

## Verification

- `pnpm --filter @llm-chat-platform/backend run tsc`
- Targeted: `pnpm --filter @llm-chat-platform/backend run test -- chat.controller.spec.ts assistant-sse.spec.ts chat.services.spec.ts chat-compress.spec.ts session.service.spec.ts`
- Optional targeted check: `/chat/stream` manual call with both providers if environment supports it.
