import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api.js";
import { LaundryPage } from "../pages/LaundryPage.jsx";

vi.mock("../api.js", () => ({ api: { get: vi.fn(), post: vi.fn() } }));

const available = [
  { _id: "shirt-1", name: "Blue shirt", category: "Tops" },
  { _id: "towel-1", name: "Bath towel", category: "Bedding" },
];

function overview(overrides = {}) {
  return {
    canSubmit: true,
    currentDay: "Monday",
    laundryDays: ["Monday"],
    availableItems: available,
    history: [],
    sessions: [],
    ...overrides,
  };
}

function renderPage() {
  return render(<MemoryRouter><LaundryPage /></MemoryRouter>);
}

describe("laundry workflow", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends only selected clothes and refreshes the closet overview", async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValue(overview());
    api.post.mockResolvedValue({});
    renderPage();

    await user.click(await screen.findByRole("checkbox", { name: /Blue shirt/ }));
    await user.click(screen.getByRole("button", { name: /Review 1 piece/ }));
    expect(screen.getByText("Blue shirt", { selector: ".handoff-review span" })).not.toBeNull();
    expect(api.post).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirm handoff" }));

    expect(api.post).toHaveBeenCalledWith("/laundry", { itemIds: ["shirt-1"] });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
    expect(screen.getByRole("checkbox", { name: /Blue shirt/ }).checked).toBe(false);
  });

  it("requires photo consent, presents AI matches for review, then confirms the reviewed handoff", async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValueOnce(overview()).mockResolvedValueOnce({ photoAssist: true }).mockResolvedValueOnce(overview());
    api.post.mockResolvedValueOnce({ handoffReviewId: "review-1", suggestions: [{ description: "A blue shirt", category: "Tops", confidenceBand: "medium", reviewReason: "The pattern is partly covered.", candidateItemIds: ["shirt-1"] }] }).mockResolvedValueOnce({});
    renderPage();

    const picker = await screen.findByLabelText("Choose 1–5 photos");
    await user.upload(picker, new File(["photo"], "shirt.jpg", { type: "image/jpeg" }));
    const analyze = screen.getByRole("button", { name: "Suggest pieces from photos" });
    expect(analyze.disabled).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: /I agree to send these photos/ }));
    await user.click(analyze);

    expect(await screen.findByText("Suggestions are ready for your review")).not.toBeNull();
    expect(screen.getAllByRole("checkbox", { name: "Blue shirt" })[0].checked).toBe(true);
    await user.click(screen.getByRole("button", { name: /Review 1 piece/ }));
    await user.click(screen.getByRole("button", { name: "Confirm handoff" }));

    const submitted = api.post.mock.calls.find(([path]) => path === "/laundry");
    expect(submitted[1]).toEqual({ itemIds: ["shirt-1"], handoffReviewId: "review-1" });
  });

  it("marks a pending item returned and reloads its history", async () => {
    const user = userEvent.setup();
    api.get
      .mockResolvedValueOnce(overview({ history: [{ _id: "event-1", item: available[0], status: "pending", sentAt: "2026-11-15T10:00:00Z" }] }))
      .mockResolvedValueOnce({ photoAssist: false })
      .mockResolvedValueOnce(overview({ history: [{ _id: "event-1", item: available[0], status: "returned", sentAt: "2026-11-15T10:00:00Z", returnedAt: "2026-11-15T12:00:00Z" }] }));
    api.post.mockResolvedValue({});
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Mark returned" }));

    expect(api.post).toHaveBeenCalledWith("/laundry/event-1/return", {});
    expect(await screen.findByText("returned")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Mark returned" })).toBeNull();
  });

  it("shows return progress for a partially received laundry session", async () => {
    const activeSession = {
      _id: "cycle-1",
      status: "in_progress",
      expectedItemCount: 2,
      returnedCount: 1,
      missingCount: 0,
      unresolvedCount: 1,
      events: [
        { _id: "event-1", item: available[0], status: "returned" },
        { _id: "event-2", item: available[1], status: "pending" },
      ],
    };
    api.get.mockResolvedValue(overview({ sessions: [activeSession] }));
    renderPage();

    expect(await screen.findByText("1 of 2 returned")).not.toBeNull();
    expect(screen.getByText("1 still expected")).not.toBeNull();
    expect(within(screen.getByRole("region", { name: "Return progress" })).getByText("Blue shirt")).not.toBeNull();
    expect(screen.getByLabelText("1 of 2 pieces returned").value).toBe(1);
  });

  it("flags an uncertain item for review and leaves it resolvable", async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValue(overview({ history: [{ _id: "event-review", item: available[0], status: "pending", sentAt: "2026-11-15T10:00:00Z" }] }));
    api.post.mockResolvedValue({});
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Needs review" }));

    expect(api.post).toHaveBeenCalledWith("/laundry/event-review/review", {});
    expect(await screen.findByText("Needs review")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Mark returned" })).not.toBeNull();
  });

  it("prevents starting a cycle outside the resident's schedule", async () => {
    api.get.mockResolvedValue(overview({ canSubmit: false, currentDay: "Tuesday" }));
    renderPage();

    expect(await screen.findByText(/Your schedule is set for other days/)).not.toBeNull();
    expect(screen.getByRole("checkbox", { name: /Blue shirt/ }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: /Review selected pieces/ }).disabled).toBe(true);
  });
});
