import { afterEach, describe, expect, it, vi } from "vitest";
import { markNotificationsRead } from "./notifications";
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
    expect(markNotificationsRead).not.toHaveBeenCalled();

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
});
