/**
 * Berseba: the number picker of the send-only token offers only channels that dial a phone
 * number, and a `channel:<id>` scope in the token list shows the number it points to.
 *
 * The Radix select is replaced by plain elements (its options only mount when it opens in a real
 * browser); what is measured is which channels become options.
 */
import { createElement, type ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import type * as ChannelSessionsModule from "@/hooks/channels/useChannelSessions";
import {
  CHANNEL_PROVIDER_SOCIAL,
  CHANNEL_PROVIDER_TELEGRAM,
  PROVIDERS_DE_MENSAGEM,
  PROVIDERS_DE_TELEFONE,
} from "@/lib/channels/capabilities";

const PHONE_PROVIDER = PROVIDERS_DE_TELEFONE[0];
// The site chat: a message channel without a phone that is neither Telegram nor social.
const SITE_PROVIDER: string =
  PROVIDERS_DE_MENSAGEM.find(
    (p) =>
      !(PROVIDERS_DE_TELEFONE as readonly string[]).includes(p) &&
      p !== CHANNEL_PROVIDER_SOCIAL &&
      p !== CHANNEL_PROVIDER_TELEGRAM,
  ) ?? "";

const deps = vi.hoisted(() => ({ sessions: [] as Array<Record<string, unknown>> }));

const WHATSAPP = "aaaaaaaa-0000-4000-8000-00000000000a";
const TELEGRAM = "bbbbbbbb-0000-4000-8000-00000000000b";
const INSTAGRAM = "cccccccc-0000-4000-8000-00000000000c";
const SITE = "dddddddd-0000-4000-8000-00000000000d";

vi.mock("@/hooks/channels/useChannelSessions", async (importOriginal) => {
  const real = await importOriginal<typeof ChannelSessionsModule>();
  return {
    ...real,
    useChannelSessions: () => ({ data: deps.sessions, isLoading: false, isError: false }),
  };
});
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <ul>{children}</ul>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <li role="option" aria-selected="false" data-value={value}>
      {children}
    </li>
  ),
}));

import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";

import { PinnedChannelBadge, SendTokenChannelPicker } from "./SendTokenChannelPicker";

const session = (id: string, provider: string, display_name: string, phone_number: string | null) => ({
  id,
  provider,
  display_name,
  phone_number,
  status: "WORKING",
});

const inPortuguese = (children: ReactNode) =>
  render(createElement(IdiomaProvider, { locale: "pt-BR", children }));

beforeEach(() => {
  deps.sessions = [
    session(WHATSAPP, PHONE_PROVIDER, "Studio", "+55 14 99999-2910"),
    session(TELEGRAM, CHANNEL_PROVIDER_TELEGRAM, "Robô", null),
    session(INSTAGRAM, CHANNEL_PROVIDER_SOCIAL, "Instagram", null),
    session(SITE, SITE_PROVIDER, "Chat do site", null),
  ];
});
afterEach(cleanup);

describe("SendTokenChannelPicker", () => {
  it("offers only channels that dial a phone number", () => {
    inPortuguese(<SendTokenChannelPicker value="" onChange={vi.fn()} />);
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.getAttribute("data-value"))).toEqual([WHATSAPP]);
    expect(options[0]).toHaveTextContent("Studio · +55 14 99999-2910");
    expect(screen.queryByText(/Nenhum número de WhatsApp/)).toBeNull();
  });

  it("says so when the organization has no WhatsApp number", () => {
    deps.sessions = deps.sessions.filter((s) => s.id !== WHATSAPP);
    inPortuguese(<SendTokenChannelPicker value="" onChange={vi.fn()} />);
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(
      screen.getByText("Nenhum número de WhatsApp conectado nesta organização."),
    ).toBeInTheDocument();
  });
});

describe("PinnedChannelBadge", () => {
  it("shows the raw scope and the number it points to", () => {
    inPortuguese(<PinnedChannelBadge scope={`channel:${WHATSAPP}`} />);
    const badge = screen.getByTestId("escopo-de-canal");
    expect(badge).toHaveTextContent(`channel:${WHATSAPP}`);
    expect(badge).toHaveTextContent("Studio · +55 14 99999-2910");
  });

  it("shows only the raw scope when the channel is not in the list (archived or other org)", () => {
    const gone = "eeeeeeee-0000-4000-8000-00000000000e";
    inPortuguese(<PinnedChannelBadge scope={`channel:${gone}`} />);
    expect(screen.getByTestId("escopo-de-canal")).toHaveTextContent(new RegExp(`^channel:${gone}$`));
  });
});
