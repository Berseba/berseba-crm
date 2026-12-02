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

## Bumping WAHA

The image is one tag for both architectures: `ghcr.io/<owner>/waha-noweb:<WAHA_TAG>`
(today `2026.10.1-p1`: WAHA 2026.10.1 NOWEB plus the two patches; `-pN` counts our rebuilds of the same
WAHA version). The workflow builds amd64 and arm64 separately and merges them into that tag. A tag that
is already in the registry is never rebuilt (production pulls by tag): a change to the patch or the
Dockerfile ships only with a new `-pN`, and editing this README does not run the workflow.

Two PRs, in this order, because the e2e of the second one pulls the new tag:

**PR 1, publish.**

1. `.github/workflows/publish-waha.yml`, `env` block: set `WAHA_TAG` and the two bases
   (`BASE_AMD64` `devlikeapro/waha:latest-<version>`, `BASE_ARM64` `devlikeapro/waha:noweb-arm-<version>`).
   If `patch-baileys.mjs` stops matching exactly once, the build fails on purpose: re-check whether the
   new Baileys already has the fix before touching the patch.
   Also the default `ARG BASE` of the `Dockerfile` (= `BASE_AMD64`; a test checks it). Merging this PR runs
   the workflow on `main`; at the end it checks anonymously that both architectures answer. If the package
   is new, make it public (GitHub > Packages > waha-noweb > Package settings) and re-run the workflow.

**PR 2, point at it** (after the new tag answers).

2. `hostgator-setup-kit/_common.sh`: set `WAHA_TAG_PADRAO` to the same tag and add the references that
   leave to `waha_pin_anterior_do_kit` (the exact list of pins the kit itself wrote: the previous
   `<owner>/waha-noweb:<tag>` goes there too; Plus, other registries and digests are never in it).
3. Same tag in the default of `docker-compose.prod.yml` and `docker-compose.local.yml`, and in `e2e.yml`.
4. Update the row in `BERSEBA.md` and add a `.changes/` fragment (`exige_acao` if the WAHA restarts on update).

Compose keeps `WAHA_NOWEB_WA_VERSION=auto-web`, so the WhatsApp Web version follows the server's.

## When to remove

When an upstream WAHA release bundles a Baileys that has both the `<status>` ack
(Baileys#2883 or equivalent; devlikeapro/waha#2346) and the `offline_batch` fix (devlikeapro/waha#2349). Then point the compose back at
`devlikeapro/waha` (compose files, `e2e.yml`, `WAHA_IMAGEM_NOME`/`WAHA_TAG_PADRAO` in the kit), add every
`<owner>/waha-noweb` tag ever published (today `2026.10.1-p1`) to `waha_pin_anterior_do_kit` so installs that
carry them migrate back on update, delete
this folder and the workflow, and drop the matching rows from `BERSEBA.md`.
