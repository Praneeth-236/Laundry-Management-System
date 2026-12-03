import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { LoginPage } from "../pages/AuthPages.jsx";

const auth = vi.hoisted(() => ({ user: null, isLoading: false, signIn: vi.fn(), signUp: vi.fn(), signOut: vi.fn(), reloadUser: vi.fn() }));
const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("../context/AuthContext.jsx", () => ({ useAuth: () => auth }));
vi.mock("../api.js", () => ({ api }));

function renderLogin(entry = "/login") {
  return render(<MemoryRouter initialEntries={[entry]}><LoginPage /></MemoryRouter>);
}

describe("Google sign-in entry point", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.user = null;
    auth.isLoading = false;
  });

  it("shows a Google sign-in link only when the server provider is enabled", async () => {
    api.get.mockResolvedValue({ google: true });
    renderLogin();

    const link = await screen.findByRole("link", { name: /Continue with Google/ });
    expect(link.getAttribute("href")).toBe("/api/auth/google/start");
    expect(screen.getByText(/does not request access to your Gmail inbox/)).not.toBeNull();
  });

  it("does not show a dead Google button when OAuth credentials are absent", async () => {
    api.get.mockResolvedValue({ google: false });
    renderLogin();

    expect(await screen.findByRole("button", { name: /Sign in/ })).not.toBeNull();
    expect(screen.queryByRole("link", { name: /Continue with Google/ })).toBeNull();
  });

  it("explains an account conflict returned from the OAuth callback", async () => {
    api.get.mockResolvedValue({ google: true });
    renderLogin("/login?error=google_account_conflict");

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("linked to a Washday account"));
  });
});
