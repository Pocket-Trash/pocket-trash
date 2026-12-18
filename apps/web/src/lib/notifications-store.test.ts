import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimNotificationToasts,
  getUnreadNotificationCount,
  markNotificationsRead,
} from "./notifications";
import { createNotificationsStore } from "./notifications-store";

vi.mock("./notifications", () => ({
  claimNotificationToasts: vi.fn(async () => ({ count: 0, latest: null })),
  getUnreadNotificationCount: vi.fn(async () => 5),
  markNotificationsRead: vi.fn(async () => 2),
}));

/** Minimal document whose visibility the test controls. */
type TestDocument = EventTarget & {
  /** Current tab visibility. */
  visibilityState: DocumentVisibilityState;
};

/** Fresh document per test, so listeners from earlier stores cannot react. */
let page: TestDocument;

beforeEach(() => {
  page = Object.assign(new EventTarget(), {
    visibilityState: "hidden" as DocumentVisibilityState,
  });
  vi.stubGlobal("document", page);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("notifications store", () => {
  it("refreshes the count and claims a toast on a live signal, only while signed in", async () => {
    page.visibilityState = "visible";
    const onToast = vi.fn();
    const store = createNotificationsStore({ onToast });
    store.refresh();
    expect(getUnreadNotificationCount).not.toHaveBeenCalled();

    store.connect("user_a");
    await vi.waitFor(() =>
      expect(claimNotificationToasts).toHaveBeenCalledOnce(),
    );
    const claim = { count: 1, latest: { id: 9, title: "Hi" } };
    vi.mocked(claimNotificationToasts).mockResolvedValueOnce(claim);
    vi.mocked(getUnreadNotificationCount).mockResolvedValueOnce(6);
    store.refresh();
    await vi.waitFor(() => expect(onToast).toHaveBeenCalledWith(claim));
    expect(store.unreadCount.get()).toBe(6);

    store.connect(null);
    store.refresh();
    await vi.waitFor(() => expect(store.unreadCount.get()).toBeNull());
    expect(getUnreadNotificationCount).toHaveBeenCalledTimes(2);
  });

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

  it("claims new notifications for one toast once the tab is visible", async () => {
    const claim = { count: 2, latest: { id: 9, title: "Approved" } };
    vi.mocked(claimNotificationToasts).mockResolvedValueOnce(claim);
    const onToast = vi.fn();
    const store = createNotificationsStore({ onToast });
    store.connect("user_a");
    await vi.waitFor(() =>
      expect(getUnreadNotificationCount).toHaveBeenCalled(),
    );
    expect(claimNotificationToasts).not.toHaveBeenCalled();

    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(onToast).toHaveBeenCalledWith(claim));
    expect(claimNotificationToasts).toHaveBeenCalledOnce();
  });

  it("shows nothing when another tab already claimed the toast", async () => {
    page.visibilityState = "visible";
    const onToast = vi.fn();
    createNotificationsStore({ onToast }).connect("user_a");
    await vi.waitFor(() =>
      expect(claimNotificationToasts).toHaveBeenCalledOnce(),
    );
    expect(onToast).not.toHaveBeenCalled();
  });

  it("dismisses the old toast and claims only for the new account", async () => {
    const onToast = vi.fn();
    const store = createNotificationsStore({ onToast });
    store.connect("user_a");
    store.connect("user_b");
    expect(onToast).toHaveBeenCalledWith(null);

    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() =>
      expect(claimNotificationToasts).toHaveBeenCalledOnce(),
    );
    store.connect(null);
    page.dispatchEvent(new Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(claimNotificationToasts).toHaveBeenCalledOnce();
    expect(getUnreadNotificationCount).toHaveBeenCalledOnce();
  });

  it("drops a claim still in flight when the account changes", async () => {
    page.visibilityState = "visible";
    vi.mocked(claimNotificationToasts).mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(resolve, 300, {
            count: 1,
            latest: { id: 1, title: "Account A" },
          }),
        ),
    );
    const onToast = vi.fn();
    const store = createNotificationsStore({ onToast });
    store.connect("user_a");
    await vi.waitFor(() =>
      expect(claimNotificationToasts).toHaveBeenCalledOnce(),
    );
    store.connect(null);
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(onToast.mock.calls).toEqual([[null]]);
  });

  it("dismisses the toast once a page marks notifications read", async () => {
    page.visibilityState = "visible";
    const claim = { count: 1, latest: { id: 1, title: "On screen" } };
    vi.mocked(claimNotificationToasts).mockResolvedValueOnce(claim);
    const onToast = vi.fn();
    const store = createNotificationsStore({ onToast });
    store.connect("user_a");
    store.watchViewed([1]);
    await vi.waitFor(() => expect(store.unreadCount.get()).toBe(2));
    expect(onToast.mock.calls).toEqual([[claim], [null]]);
  });
});
