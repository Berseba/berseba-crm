# WAHA NOWEB with two Baileys patches

The `waha-noweb` image on GHCR (under the repository owner) is the upstream `devlikeapro/waha` NOWEB image with two
fixes applied to the bundled Baileys `7.0.0-rc14`. Built by
`.github/workflows/publish-waha.yml`; context in issue #183.

| Patch | Upstream report | What it fixes |
|---|---|---|
| Ack `<status>` stanzas | devlikeapro/waha#2346 (Baileys PR #2883, not merged) | The server kills the stream with `Stream Errored (ack)` about every 50 min (~40 drops per session per day). |
| Request `offline_batch` until the queue ends | devlikeapro/waha#2349 (Baileys#2810) | After a reconnect with a big offline queue the session stays `WORKING` but deaf. |

`patch-baileys.mjs` asserts that every replacement matches exactly once, so a base image
whose Baileys changed fails the build instead of shipping half a patch. The `Dockerfile`
takes the upstream image as `ARG BASE`; the tag and the two bases (amd64 and arm64
upstream tags are single-arch) live in the `env` block of the workflow, the only place to
edit on the next bump.

## When to remove

When an upstream WAHA release bundles a Baileys that has both the `<status>` ack
(Baileys#2883 or equivalent) and the `offline_batch` fix. Then point the compose back at
`devlikeapro/waha`, delete this folder and the workflow, and drop the matching row from
`BERSEBA.md`.
