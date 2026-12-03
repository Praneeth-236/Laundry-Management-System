import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ProfilePage } from "../pages/ProfilePage.jsx";

const auth = vi.hoisted(() => ({
  user: { timezone: null, laundryRemindersEnabled: false, laundryDays: ["Monday"], email: "mira@example.test", emailVerified: true, hasPassword: true },
  reloadUser: vi.fn(),
}));
const api = vi.hoisted(() => ({ patch: vi.fn() }));

vi.mock("../context/AuthContext.jsx", () => ({ useAuth: () => auth }));
vi.mock("../api.js", () => ({ api }));

describe("laundry reminder preferences", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.user = { timezone: null, laundryRemindersEnabled: false, laundryDays: ["Monday"], email: "mira@example.test", emailVerified: true, hasPassword: true };
  });

  it("saves opt-in and the selected timezone", async () => {
    const user = userEvent.setup();
    api.patch.mockResolvedValue({ user: { laundryRemindersEnabled: true } });
    render(<MemoryRouter><ProfilePage /></MemoryRouter>);

    await user.clear(screen.getByLabelText("Timezone"));
    await user.type(screen.getByLabelText("Timezone"), "Asia/Kolkata");
    await user.click(screen.getByLabelText("Email me on my laundry days"));
    await user.click(screen.getByRole("button", { name: /Save reminder settings/ }));

    expect(api.patch).toHaveBeenCalledWith("/profile/reminders", {
      timezone: "Asia/Kolkata",
      laundryRemindersEnabled: true,
    });
    expect(await screen.findByRole("status")).toHaveProperty("textContent", expect.stringContaining("5:30 PM laundry reminders are on"));
    expect(auth.reloadUser).toHaveBeenCalledOnce();
  });
});
