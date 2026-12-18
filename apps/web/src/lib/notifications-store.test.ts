import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getUnreadNotificationCount,
  markNotificationsRead,
} from "./notifications";
import { createNotificationsStore } from "./notifications-store";

vi.mock("./notifications", () => ({
  getUnreadNotificationCount: vi.fn(async () => 5),
  markNotificationsRead: vi.fn(async () => 2),
}));

/** Minimal document whose visibility the test controls. */
const page = new EventTarget() as EventTarget & {
  /** Current tab visibility. */
  visibilityState: DocumentVisibilityState;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("notifications store", () => {
  it("marks a page read only once the tab is visible", async () => {
    page.visibilityState = "hidden";
    vi.stubGlobal("document", page);
    const store = createNotificationsStore();
    store.connect("user_a");
    await vi.waitFor(() => expect(store.unreadCount.get()).toBe(5));

    store.watchViewed([1, 2]);
    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(store.unreadCount.get()).toBe(2));
    expect(markNotificationsRead).toHaveBeenCalledOnce();
    expect(markNotificationsRead).toHaveBeenCalledWith({
      data: { ids: [1, 2] },
    });
  });

  it("marks nothing when the page leaves before the tab is visible", () => {
    page.visibilityState = "hidden";
    vi.stubGlobal("document", page);
    const stop = createNotificationsStore().watchViewed([1]);
    stop();
    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    expect(markNotificationsRead).not.toHaveBeenCalled();
  });

  it("keeps a mark-read count from a page that loaded before the account connected", async () => {
    page.visibilityState = "visible";
    vi.stubGlobal("document", page);
    vi.mocked(getUnreadNotificationCount).mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(resolve, 300, 5)),
    );
    const store = createNotificationsStore();
    store.connect("user_a");
    store.watchViewed([1]);
    await vi.waitFor(() =>
      expect(getUnreadNotificationCount).toHaveBeenCalled(),
    );
    expect(markNotificationsRead).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(store.unreadCount.get()).toBe(2));
  });

  it("still sends a mark-read queued before the first account connects", async () => {
    page.visibilityState = "visible";
    vi.stubGlobal("document", page);
    const store = createNotificationsStore();
    store.watchViewed([1]);
    store.connect("user_a");
    await vi.waitFor(() =>
      expect(getUnreadNotificationCount).toHaveBeenCalled(),
    );
    expect(markNotificationsRead).toHaveBeenCalledOnce();
    expect(
      vi.mocked(markNotificationsRead).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(getUnreadNotificationCount).mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("drops answers that started before an account switch", async () => {
    vi.mocked(getUnreadNotificationCount)
      .mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(resolve, 300, 5)),
      )
      .mockResolvedValueOnce(7);
    const store = createNotificationsStore();
    const seen: Array<number | null> = [];
    store.unreadCount.listen((value) => {
      seen.push(value);
    });
    store.connect("user_a");
    await vi.waitFor(() =>
      expect(getUnreadNotificationCount).toHaveBeenCalled(),
    );
    store.connect("user_b");
    await vi.waitFor(() => expect(store.unreadCount.get()).toBe(7));
    expect(seen).not.toContain(5);
    expect(getUnreadNotificationCount).toHaveBeenCalledTimes(2);
  });
});
