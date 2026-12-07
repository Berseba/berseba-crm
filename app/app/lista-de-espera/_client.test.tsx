import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { ListaDeEsperaDoSalao } from "./_client";

const { get, patch, success, info } = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({ apiClient: { get, patch } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("sonner", () => ({ toast: { success, info } }));

beforeEach(() => {
  vi.resetAllMocks();
  get.mockResolvedValue({
    data: {
      config: { ativa: true },
      fila: [
        {
          id: "entry-1",
          contact_id: "contact-1",
          contato: "Test Client",
          telefone: "+12025550118",
          pedido: { servico: "escova", comprimento: "medio", profissional: null },
          data_de: "2026-12-15",
          data_ate: "2027-01-15",
          status: "waiting",
        },
      ],
      encerradas: [],
      servicos: [],
      profissionais: {},
    },
  });
});

it("opens the existing CRM profile for the client in the waitlist", async () => {
  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <ListaDeEsperaDoSalao podeConfigurar={false} podeOperar />
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("link", { name: /Test Client.*2025550118.*Ficha do contato/ })).toHaveAttribute(
    "href",
    "/app/contacts/contact-1",
  );
});

it.each([
  { offers: 1, notification: success, text: "Oferta enviada" },
  { offers: 0, notification: info, text: "Nenhuma oferta foi enviada nesta busca." },
])(
  "reports the outcome of a manual search with $offers offers",
  async ({ offers, notification, text }) => {
    let finishSearch!: (result: unknown) => void;
    patch.mockReturnValue(
      new Promise((resolve) => {
        finishSearch = resolve;
      }),
    );
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <ListaDeEsperaDoSalao podeConfigurar={false} podeOperar />
      </QueryClientProvider>,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Procurar vaga agora" }));
    expect(await screen.findByRole("button", { name: "Procurando…" })).toBeDisabled();
    expect(patch).toHaveBeenCalledWith(
      "/api/v1/avec/lista-de-espera/entry-1",
      { acao: "procurar" },
      { timeoutMs: 120_000 },
    );

    finishSearch({ data: { avaliadas: 1, ofertadas: offers } });
    await waitFor(() => expect(notification).toHaveBeenCalledWith(text));
    expect(await screen.findByRole("button", { name: "Procurar vaga agora" })).toBeEnabled();
  },
);
