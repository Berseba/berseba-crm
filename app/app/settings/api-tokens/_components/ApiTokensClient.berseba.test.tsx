/**
 * Berseba: the API Tokens screen asks for the number when `whatsapp:send` is checked, and sends
 * `channel:<id>` with the scopes, and `whatsapp:send` travels alone (checking it clears and locks
 * the other scopes). The picker itself (a Radix select over the channel list) is replaced by a
 * plain select: what is measured is the form, not the list query (that one is measured in
 * `SendTokenChannelPicker.berseba.test.tsx`).
 */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const deps = vi.hoisted(() => ({ mutateAsync: vi.fn(), toastError: vi.fn() }));

const CHANNEL = "aaaaaaaa-0000-4000-8000-00000000000a";

vi.mock("@/hooks/team/useApiTokens", () => ({
  useApiTokens: () => ({ isLoading: false, data: { data: [] } }),
  useCreateApiToken: () => ({ mutateAsync: deps.mutateAsync, isPending: false }),
  useRevokeApiToken: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { error: deps.toastError, success: vi.fn() } }));
vi.mock("./SendTokenChannelPicker", () => ({
  SendTokenChannelPicker: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (v: string) => void;
  }) => (
    <select aria-label="numero" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      <option value={CHANNEL}>2910</option>
    </select>
  ),
  PinnedChannelBadge: ({ scope }: { scope: string }) => <span>{scope}</span>,
}));

import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";

import { ApiTokensClient } from "./ApiTokensClient";

function openForm() {
  render(createElement(IdiomaProvider, { locale: "pt-BR", children: <ApiTokensClient /> }));
  fireEvent.click(screen.getByRole("button", { name: "Criar token" }));
  fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Admin Fit" } });
}

const sendScopeButton = () => screen.getByRole("button", { name: /^whatsapp:send — / });

beforeEach(() => {
  vi.clearAllMocks();
  deps.mutateAsync.mockResolvedValue({ data: { plaintext: "dsk_x_y", _warning: "" } });
});
afterEach(cleanup);

describe("API Tokens › send-only WhatsApp token", () => {
  it("the number picker only appears with whatsapp:send checked", () => {
    openForm();
    expect(screen.queryByLabelText("numero")).toBeNull();
    fireEvent.click(sendScopeButton());
    expect(screen.getByLabelText("numero")).toBeInTheDocument();
  });

  it("without a number, nothing is created", async () => {
    openForm();
    fireEvent.click(sendScopeButton());
    fireEvent.click(screen.getByRole("button", { name: "Criar" }));

    await waitFor(() =>
      expect(deps.toastError).toHaveBeenCalledWith("Escolha o número que vai enviar."),
    );
    expect(deps.mutateAsync).not.toHaveBeenCalled();
  });

  it("with a number, the token goes out with whatsapp:send and channel:<id>", async () => {
    openForm();
    fireEvent.click(sendScopeButton());
    fireEvent.change(screen.getByLabelText("numero"), { target: { value: CHANNEL } });
    fireEvent.click(screen.getByRole("button", { name: "Criar" }));

    await waitFor(() => expect(deps.mutateAsync).toHaveBeenCalledTimes(1));
    expect(deps.mutateAsync.mock.calls[0]![0]).toMatchObject({
      name: "Admin Fit",
      scopes: ["whatsapp:send", `channel:${CHANNEL}`],
    });
  });

  it("checking whatsapp:send clears the other scopes and locks them; unchecking unlocks them", async () => {
    openForm();
    const mcpRead = () => screen.getByRole("button", { name: /^mcp:read — / });
    fireEvent.click(mcpRead());
    expect(mcpRead()).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(sendScopeButton());
    expect(sendScopeButton()).toHaveAttribute("aria-pressed", "true");
    expect(mcpRead()).toHaveAttribute("aria-pressed", "false");
    expect(mcpRead()).toBeDisabled();
    expect(screen.getByRole("button", { name: /^mcp:write — / })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^role:admin — / })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("numero"), { target: { value: CHANNEL } });
    fireEvent.click(screen.getByRole("button", { name: "Criar" }));
    await waitFor(() => expect(deps.mutateAsync).toHaveBeenCalledTimes(1));
    expect(deps.mutateAsync.mock.calls[0]![0].scopes).toEqual([
      "whatsapp:send",
      `channel:${CHANNEL}`,
    ]);
  });

  it("unchecking whatsapp:send unlocks the other scopes", () => {
    openForm();
    fireEvent.click(sendScopeButton());
    fireEvent.click(sendScopeButton());
    expect(sendScopeButton()).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: /^mcp:read — / })).toBeEnabled();
    expect(screen.queryByLabelText("numero")).toBeNull();
  });
});
