---
name: skill-gateway
description: The skill library is selected per message by Skill Gateway. Use this when you need to search the library, read a skill, or check why no skill was suggested.
---

# Skill Gateway (BB plugin)

The host skill roster stays visible. For each user message, BB may add one
relevance tag. The tag names one skill, or says that no skill in the roster
appears relevant. You can ignore the tag.

Composer skill mentions list and load through `https://skills.inhouse.works/mcp`.
Manage skills at `https://skills.inhouse.works`.

The BB dashboard panel, its `/ui` and `/api` relay, and the plugin's copy of
the local data server are retired. This plugin does not start or stop a
server on port 8741.

## Inspect the plugin

```bash
bb skill-gateway status --json
```

Reports the select entrypoint and library root. Both paths must exist on the
BB server machine when selection reads skill files there. Selection does not
create that directory.

## Select for a prompt by hand

```bash
echo '{"prompt":"fix the flaky upload test","sessionId":"manual","threadId":"thr_…"}' > /tmp/req.json
bb skill-gateway select --json "$(cat /tmp/req.json)"
```

`threadId` is optional and only used for the ledger.

Returns `{name, context, reason, inline, latency_ms, candidates}`. `name` is
`null` when Jev rejects the prompt, no candidate matched, or selection failed;
`reason` says which. `context` is the ignorable relevance tag, or empty when
lookup fails. `inline` is false.

## Limits

- One suggestion per user message.
- Selection needs the TypeSafe key on the server machine. Without it the
  answer is `credential_unavailable` and no tag is added.
- Prompt and candidate excerpts are sent to TypeSafe. Nothing is logged here.
- Every selection writes one `gate_decision` row to the ledger.
- HTTP route `/select` requires the plugin token: `bb plugin token skill-gateway`.
