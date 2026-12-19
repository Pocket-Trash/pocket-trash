import {
  FeedbackStateError,
  FeedbackSubmissionLimitError,
} from "@package/services";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { staff } from "./user-routes.fixtures.js";
import type { UserRuntime, UserServices } from "./user-routes.js";

/** A feedback row as the service returns it, with fields the API must drop. */
const row = {
  category: "feature" as const,
  completedAt: null,
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  description: "Let me save searches.",
  hasPermanentVote: false,
  hasVoted: true,
  id: 1001,
  linearClientUuid: "3f1c7a5e-0000-4000-8000-000000000000",
  status: "requested" as const,
  submitterClerkId: "user_other",
  title: "Saved searches",
  updatedAt: new Date("2026-12-02T00:00:00.000Z"),
  voteCount: 4,
};

/** The same row as the API returns it. */
const item = {
  category: "feature",
  completedAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  description: "Let me save searches.",
  hasPermanentVote: false,
  hasVoted: true,
  id: 1001,
  status: "requested",
  title: "Saved searches",
  updatedAt: "2026-12-02T00:00:00.000Z",
  voteCount: 4,
};

/**
 * Builds an app whose feedback routes use a fake feedback service.
 *
 * @returns The app and the fake service.
 */
function setup() {
  const feedback = {
    findDuplicates: vi.fn(async () => [row]),
    listActive: vi.fn(async () => [row]),
    listCompleted: vi.fn(async () => [row]),
    listMine: vi.fn(async () => ({ hasNext: true, items: [row] })),
    submit: vi.fn(async () => ({ ...row, id: 1002 })),
    toggleVote: vi.fn(async () => false),
  };
  const runtime: UserRuntime = {
    authenticate: vi.fn(async () => staff),
    services: {
      catalog: {} as UserServices["catalog"],
      collections: {} as UserServices["collections"],
      notifications: {} as UserServices["notifications"],
      userSettings: {} as UserServices["userSettings"],
      search: {} as UserServices["search"],
      users: {} as UserServices["users"],
      resources: {} as UserServices["resources"],
      trends: {} as UserServices["trends"],
      feedback: feedback as unknown as UserServices["feedback"],
    },
  };
  return { app: createApp({ userRuntime: runtime }), feedback };
}

/** Headers that carry a test session token. */
const headers = { authorization: "Bearer token" };

/**
 * Sends one JSON request.
 *
 * @param app - App under test.
 * @param path - Path below the API prefix.
 * @param body - JSON body.
 * @returns The response.
 */
async function post(
  app: ReturnType<typeof createApp>,
  path: string,
  body: unknown,
) {
  return await app.request(`/api/v0${path}`, {
    body: JSON.stringify(body),
    headers: { ...headers, "content-type": "application/json" },
    method: "POST",
  });
}

describe("feedback routes", () => {
  it("lists active and completed feedback without Clerk or Linear IDs", async () => {
    const { app, feedback } = setup();
    for (const [path, method] of [
      ["/api/v0/feedback?search=%20saved%20", "listActive"],
      ["/api/v0/feedback/completed?search=saved", "listCompleted"],
    ] as const) {
      const response = await app.request(path, { headers });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([item]);
      expect(feedback[method]).toHaveBeenCalledWith("user_staff", "saved");
    }
  });

  it("lists the user's own feedback one page at a time", async () => {
    const { app, feedback } = setup();
    const response = await app.request("/api/v0/feedback/mine?offset=30", {
      headers,
    });
    expect(await response.json()).toEqual({ hasNext: true, items: [item] });
    expect(feedback.listMine).toHaveBeenCalledWith("user_staff", {
      offset: 30,
      search: "",
    });
  });

  it("rejects a search over 120 characters", async () => {
    const { app, feedback } = setup();
    const response = await app.request(
      `/api/v0/feedback?search=${"x".repeat(121)}`,
      { headers },
    );
    expect(response.status).toBe(400);
    expect(feedback.listActive).not.toHaveBeenCalled();
  });

  it("finds feedback similar to a proposed title", async () => {
    const { app, feedback } = setup();
    const response = await post(app, "/feedback/similar", {
      title: "  Saved searches ",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([item]);
    expect(feedback.findDuplicates).toHaveBeenCalledWith(
      "user_staff",
      "Saved searches",
    );
  });

  it("submits feedback for the signed-in user", async () => {
    const { app, feedback } = setup();
    const response = await post(app, "/feedback", {
      category: "feature",
      description: " Let me save searches. ",
      submitterClerkId: "user_other",
      title: "Saved searches",
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: 1002 });
    expect(feedback.submit).toHaveBeenCalledWith({
      category: "feature",
      description: "Let me save searches.",
      submitterClerkId: "user_staff",
      title: "Saved searches",
    });
  });

  it("returns 422 when the user reached the open-feedback limit", async () => {
    const { app, feedback } = setup();
    feedback.submit.mockRejectedValueOnce(new FeedbackSubmissionLimitError());
    const response = await post(app, "/feedback", {
      description: "Details",
      title: "Another idea",
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: "unprocessable",
      message: "web.feedback.new.limit",
    });
  });

  it("rejects a bad submission with the generic feedback error and no write", async () => {
    const { app, feedback } = setup();
    const response = await post(app, "/feedback", {
      category: "other",
      description: "Details",
      title: "   ",
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "invalid_request",
      fieldErrors: {
        category: ["web.feedback.new.failure"],
        title: ["web.feedback.new.failure"],
      },
    });
    expect(feedback.submit).not.toHaveBeenCalled();
  });

  it("passes an empty category to the service as no category", async () => {
    const { app, feedback } = setup();
    await post(app, "/feedback", {
      category: "",
      description: "Details",
      title: "Idea",
    });
    expect(feedback.submit).toHaveBeenCalledWith(
      expect.objectContaining({ category: undefined }),
    );
  });

  it("toggles the user's vote and returns 404 for feedback that cannot take votes", async () => {
    const { app, feedback } = setup();
    const response = await app.request("/api/v0/feedback/1001/vote", {
      headers,
      method: "POST",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ hasVoted: false });
    expect(feedback.toggleVote).toHaveBeenCalledWith(1001, "user_staff");

    feedback.toggleVote.mockRejectedValueOnce(new FeedbackStateError());
    const missing = await app.request("/api/v0/feedback/9/vote", {
      headers,
      method: "POST",
    });
    expect(missing.status).toBe(404);
  });
});
