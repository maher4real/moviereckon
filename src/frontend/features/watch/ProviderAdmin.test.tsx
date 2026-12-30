import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import ProviderAdmin from "./ProviderAdmin";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/frontend/api/http", () => ({ fetchWithAuth: api }));
vi.mock("@/frontend/components/layout/Header", () => ({ default: () => null }));
afterEach(cleanup);

it("persists provider toggles and displays the server's updated status", async () => {
  const client = new QueryClient();
  api.mockResolvedValueOnce(Response.json({ repos: [], plavio: false, revision: 0 }))
    .mockResolvedValueOnce(Response.json({ repos: [], plavio: true, revision: 1 }));
  render(<QueryClientProvider client={client}><ProviderAdmin /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Enable Plavio HD" }));
  expect(await screen.findByRole("button", { name: "Disable Plavio HD" })).toBeInTheDocument();
  expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({ op: "toggle", name: "plavio", enabled: true });
  client.clear();
});
