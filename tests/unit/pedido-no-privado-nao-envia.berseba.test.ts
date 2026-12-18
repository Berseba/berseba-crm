/**
 * Berseba: the group "eu quero" rule never sends a message on its own (phase 1 is manual).
 *
 * The rule writes an assisted-mode draft (`ai_reply_drafts`) and nothing else that reaches the
 * customer: only a person's approval (`fn_reply_action`, the review panel) queues the send. This
 * test reads the two source files and fails if either starts importing a send path, approving a
 * draft, or writing a job.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ARQUIVOS = ["lib/grupos/pedido-no-privado.berseba.ts", "lib/grupos/pedido-no-privado.handler.ts"];

const codigo = (arquivo: string) =>
  readFileSync(join(process.cwd(), arquivo), "utf8")
    // Comments may talk about sending; only code counts.
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("group 'eu quero' rule never sends by itself", () => {
  it.each(ARQUIVOS)("%s imports no send path and approves nothing", (arquivo) => {
    const src = codigo(arquivo);
    const imports = [...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    for (const caminho of imports) {
      expect(caminho).not.toMatch(/waha\/(send|client)|send-whatsapp|send-ai-message|messages\/_handler|approved-reply|outbound|enfileirar|job/i);
    }
    expect(src).not.toMatch(/fn_reply_action|job_queue|enqueue|sendText|\.insert\(\s*\{[^}]*direction:\s*"outbound"/);
    expect(src).not.toMatch(/status\s*=\s*'approved'|'sending'|"approved"/);
  });

  it("the draft it writes is born pending (or stale/failed), never approved", () => {
    const src = codigo("lib/grupos/pedido-no-privado.berseba.ts");
    const estados = [...src.matchAll(/'(pending|stale|failed|approved|sending|sent)'/g)].map((m) => m[1]);
    expect(new Set(estados)).toEqual(new Set(["stale", "pending", "failed"]));
  });
});
