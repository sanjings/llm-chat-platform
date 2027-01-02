---
name: chat-session-streaming
description: Coordinate cross-layer streaming chat work in this repository. Use when tasks span frontend session state/rendering and backend /chat/stream SSE, cooperative cancellation, stream errors, model routing, or message persistence.
---

# Chat Session Streaming

## Purpose

Use this as the router skill for any end-to-end chat streaming change.

## Load Order

1. Always load [project-js-fullstack-conventions](../project-js-fullstack-conventions/SKILL.md) first.
2. Then load one or both specialized skills:
   - Frontend: [chat-session-streaming-frontend](../chat-session-streaming-frontend/SKILL.md)
   - Backend: [chat-session-streaming-backend](../chat-session-streaming-backend/SKILL.md)

## Routing Rules

1. UI/session store/rendering only -> frontend skill.
2. `/chat/stream`, `/chat/stream/cancel`, provider SSE, DTO, model switching, persistence only -> backend skill.
3. Request/response contract or behavior across both layers -> both skills.

## Non-Negotiable Invariants

- Session isolation: stream updates must be scoped by session key plus request identity.
- Request payload contract: outbound `messages` cannot end with assistant placeholder; tail must be user prompt.
- New-session flow: backend returns `session-id` header; frontend registers it immediately and migrates draft state to the real session.
- Stop behavior: stopping current panel cannot implicitly kill another session's stream. It requests cooperative cancel and waits for the SSE to end (grace period, then fallback abort), so generated content and `save_failed` can still arrive.
- Persistence semantics: one user message before the stream call; one assistant message at stream end when `content` or `reasoning` is non-empty. Reasoning-only answers are saved with empty `content`; both empty means no assistant message.
- Error protocol: after SSE headers are sent, failures use `event: error` with `data: {"type":"chat-error","code","message"}` (`timeout` | `connection_closed` | `upstream_error` | `save_failed`). Upstream HTTP 200 `data.error` frames are failures, not normal completion.

## Cross-Layer Checklist

- DTO and frontend request body stay aligned (`messages`, `sessionId`, `modelId`, `responseFormat`, optional `enableThinking`).
- Cancel contract stays aligned: `POST /chat/stream/cancel` with `{ sessionId }`, only the owning user's active stream, idempotent after completion.
- SSE parser compatibility remains valid for both OpenAI-compatible delta and DashScope full-text styles, with reasoning kept separate from content.
- Error path closes stream cleanly and does not double-write responses; `save_failed` must reach the client while SSE is still open.
- Client disconnect is detected from `res.on('close')` only; upstream `aborted` is a model-side error.
- Model switch rule: a session model can be switched explicitly while no stream is active (`PUT /api/session/:id/model`, or an explicit `modelId` on `/chat/stream`); effective model priority is `reqModel || boundModelId || undefined`. Switching while a stream is in flight is rejected, and a session cannot open a concurrent stream. Failed switches/auth never overwrite `Session.llmModelId`. Each assistant message stores its actual `Message.modelId` (`USER` rows stay `NULL`); history is immutable.
- Thinking mode rule: `GET /chat/models` exposes `thinkingMode` (`optional` | `always` | `unsupported`) and `defaultThinking` from the backend single source of truth; `/chat/stream` accepts optional `enableThinking`, and the backend normalizes unsupported/always/optional parameters and `max_tokens` before calling the provider.
- SSE usage rule: stream requests include `stream_options: { include_usage: true }` by default (`LLM_INCLUDE_USAGE=false` disables immediately). On HTTP 400 whose body mentions `stream_options` / `include_usage`, the backend retries once without `stream_options`. Only a trailing `usage` frame with non-negative safe integers and at least one count `> 0` is persisted to assistant `promptTokens` / `completionTokens`; missing or invalid usage stays `NULL` and never blocks the stream. Frontend silently hides absent usage and never fabricates `0 tok`.
- Context summary rule: when `Session.contextSummary` and `Session.summaryUpToMessageId` are active, the backend authoritatively rebuilds dialog history from DB messages with `id > summaryUpToMessageId` plus the current user turn (`markdownSystemPrompt` → `effectiveSystemPrompt` → summary system message → post-anchor history → current turn); client-sent pre-anchor history is never resent. A rewrite whose `anchorId <= summaryUpToMessageId` skips the old summary and clears `contextSummary` + `summaryUpToMessageId` atomically inside the `commitRewrite` transaction (failed rewrites keep the summary).
- Compress / summary endpoints: `POST /api/chat/compress` (`{ sessionId }`) takes the synchronous `ActiveStreamRegistry` placeholder lock, requires >= 6 persisted messages, keeps the latest 4 (`newAnchorId = messages[len-5].id`), rejects `oldAnchorId >= newAnchorId`, merges incrementally with the old summary, strips `<<<FILE` raw content to filename summaries, caps input at 40,000 chars, calls the provider non-streaming with optional thinking off and `max_tokens <= 4096` (timeout 60s), stores only `choices[0].message.content` trimmed to 4,000 chars, and never overwrites the old summary on failure. `PUT /api/session/:id/summary` edits/clears `contextSummary` (`<= 4000` chars); empty/null clears the anchor too, non-empty requires an existing anchor, streaming returns 409, cross-user returns 403.

## Validation

- `pnpm --filter @llm-chat-platform/portal exec tsc --noEmit`
- `pnpm --filter @llm-chat-platform/backend run tsc`
- `pnpm --filter @llm-chat-platform/backend run test -- chat.services.spec.ts chat.controller.spec.ts session.service.spec.ts`
- Manual: stream in A, switch to B, stop B, return to A; verify no cross-session pollution.
- Manual: switch model on an idle session, verify history stays on the old model and the next assistant message records the new `modelId`; switch during a stream is rejected.
- Manual: stop mid-stream and confirm partial content persists, the SSE closes within the grace period, and save failures are visible.
