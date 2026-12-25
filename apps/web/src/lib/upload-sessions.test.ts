import { formatTranslation } from "@pocket-trash/localizations";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/env/client", () => ({
  clientEnv: { VITE_API_URL: "https://api.example.test" },
}));

import {
  appendResourceUploadFiles,
  formatMiB,
  getUploadErrorTranslation,
  UploadRequestError,
  uploadImages,
  uploadResourceSession,
  validateImages,
  validateResourceImages,
  validateResourceUpload,
} from "./upload-sessions";

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("resource upload sessions", () => {
  it("limits resource sessions to ten files and ten images", () => {
    expect(
      validateResourceUpload(
        Array.from({ length: 11 }, (_, i) =>
          file(`${i}.pdf`, 1, "application/pdf"),
        ),
      ),
    ).toEqual({
      key: "web.resources.validation.tooManyFiles",
      params: { maxFiles: 10 },
    });
    expect(
      validateResourceImages(
        Array.from({ length: 11 }, (_, i) => file(`${i}.png`, 1, "image/png")),
      ),
    ).toEqual({
      key: "web.resources.validation.tooManyImages",
      params: { maxImages: 10 },
    });
  });

  it("accepts images through 25 MiB while retaining the 20 MiB resource-file limit", () => {
    expect(
      validateResourceImages([
        file("photo.png", 25 * 1024 * 1024, "image/png"),
      ]),
    ).toBeUndefined();
    expect(
      validateResourceImages([
        file("photo.png", 25 * 1024 * 1024 + 1, "image/png"),
      ]),
    ).toEqual({
      key: "web.resources.validation.imageTooLarge",
      params: { maxSize: "25 MiB" },
    });
  });

  it("appends files selected in separate picker or drop actions", () => {
    const first = file("one.stl", 1);
    const second = file("two.stl", 1);

    expect(appendResourceUploadFiles([first], [second])).toEqual([
      first,
      second,
    ]);
  });

  it("normalizes an STL with no browser MIME type to octet-stream", async () => {
    const stl = file("GUIDE TRIM TOOL_No-Text.stl", 3, "");
    const requests: Array<{
      /**
       * Request options captured by the test double.
       */
      init?: RequestInit;
      /** Request URL captured by the test double. */
      url: string;
    }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      requests.push({ init, url });
      if (url.endsWith("/upload-sessions")) {
        return jsonResponse({
          expiresAt: "2026-09-17T01:00:00.000Z",
          id: "session-id",
          uploads: [
            {
              contentType: "application/octet-stream",
              fileName: stl.name,
              id: "file-1",
              kind: "file",
              size: stl.size,
            },
          ],
        });
      }
      if (url.endsWith("/complete")) {
        return jsonResponse({ resourceId: 1000, version: 1 });
      }
      return new Response(null, { status: 204 });
    });

    expect(validateResourceUpload([stl])).toBeUndefined();
    await uploadResourceSession({
      categories: ["Tools"],
      description: "Description",
      fetch: fetchMock,
      files: [stl],
      /**
       * Supplies authentication for the upload request.
       *
       * @returns A test authentication token.
       */
      getToken: async () => "token",
      isPrivate: true,
      name: "Tool",
      operation: "create",
    });

    expect(JSON.parse(String(requests[0]?.init?.body))).toMatchObject({
      files: [{ contentType: "application/octet-stream" }],
      payload: { isPrivate: true },
    });
    expect(requests[1]?.init?.headers).toMatchObject({
      "content-type": "application/octet-stream",
    });
  });

  it("rejects duplicate names and declared size limits before the API", () => {
    expect(
      validateResourceUpload([file("Tool.stl", 1), file("tool.STL", 1)]),
    ).toEqual({
      key: "web.resources.validation.duplicateFilename",
      params: { filename: "tool.STL" },
    });
    expect(
      validateResourceUpload([file("large.stl", 20 * 1024 * 1024 + 1)]),
    ).toEqual({
      key: "web.resources.validation.fileTooLarge",
      params: { filename: "large.stl", maxSize: "20 MiB" },
    });
    expect(
      validateResourceUpload([
        file("one.stl", 18 * 1024 * 1024),
        file("two.stl", 18 * 1024 * 1024),
        file("three.stl", 18 * 1024 * 1024),
        file("four.stl", 18 * 1024 * 1024),
        file("five.stl", 18 * 1024 * 1024),
        file("six.stl", 18 * 1024 * 1024),
      ]),
    ).toEqual({
      key: "web.resources.validation.sessionTooLarge",
      params: { maxSize: "100 MiB" },
    });
  });

  it("uses one raw PUT per file before idempotent completion", async () => {
    const files = [file("one.stl", 3), file("two.stl", 3)];
    const preview = file("preview.webp", 3, "image/webp");
    const requests: Array<{
      /**
       * Request options captured by the test double.
       */
      init?: RequestInit;
      /** Request URL captured by the test double. */
      url: string;
    }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      requests.push({ init, url });
      if (url.endsWith("/upload-sessions")) {
        return jsonResponse({
          expiresAt: "2026-09-17T01:00:00.000Z",
          id: "session-id",
          uploads: files
            .map((upload, index) => ({
              contentType: upload.type,
              fileName: upload.name,
              id: `file-${index + 1}`,
              kind: "file",
              size: upload.size,
            }))
            .concat({
              contentType: preview.type,
              fileName: preview.name,
              id: "image-file",
              kind: "image",
              size: preview.size,
            }),
        });
      }
      if (url.endsWith("/complete")) {
        return jsonResponse({ resourceId: 1000, version: 1 });
      }
      return new Response(null, { status: 204 });
    });

    await expect(
      uploadResourceSession({
        categories: ["Tools"],
        description: "Description",
        fetch: fetchMock,
        files,
        /**
         * Supplies authentication for the upload request.
         *
         * @returns A test authentication token.
         */
        getToken: async () => "token",
        images: [preview],
        name: "Tool",
        operation: "create",
      }),
    ).resolves.toEqual({ resourceId: 1000, version: 1 });

    expect(requests.map(({ init }) => init?.method)).toEqual([
      "POST",
      "PUT",
      "PUT",
      "PUT",
      "POST",
    ]);
    expect(requests[1]?.init?.body).toBe(files[0]);
    expect(requests[2]?.init?.body).toBe(files[1]);
    expect(requests[3]?.init?.body).toBe(preview);
  });

  it("forwards measured upload progress from the file transport", async () => {
    const stl = file("tool.stl", 4);
    const progress: number[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      return url.endsWith("/upload-sessions")
        ? jsonResponse({
            expiresAt: "2026-09-17T01:00:00.000Z",
            id: "session-id",
            uploads: [
              {
                contentType: stl.type,
                fileName: stl.name,
                id: "file-1",
                kind: "file",
                size: stl.size,
              },
            ],
          })
        : jsonResponse({ resourceId: 1000, version: 1 });
    });

    await uploadResourceSession({
      fetch: fetchMock,
      files: [stl],
      /**
       * Supplies authentication for the upload request.
       *
       * @returns A test authentication token.
       */
      getToken: async () => "token",
      /**
       * Records progress percentages reported by the transport.
       *
       * @param _fileName - File whose progress changed.
       * @param percent - Upload completion percentage.
       * @returns The number of recorded progress updates.
       */
      onProgress: (_fileName, percent) => progress.push(percent),
      operation: "version",
      resourceId: 1000,
      /**
       * Simulates a successful transfer with two measured progress updates.
       *
       * @param request - Upload request whose listener receives progress.
       * @returns A successful empty upload response.
       */
      uploadFile: async ({ onProgress }) => {
        onProgress(25);
        onProgress(75);
        return new Response(null, { status: 204 });
      },
    });

    expect(progress).toEqual([25, 75]);
  });

  it("retries idempotent completion after a server failure", async () => {
    const stl = file("tool.stl", 3);
    let completionAttempts = 0;
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/upload-sessions")) {
        return jsonResponse({
          expiresAt: "2026-09-17T01:00:00.000Z",
          id: "session-id",
          uploads: [
            {
              contentType: stl.type,
              fileName: stl.name,
              id: "file-1",
              kind: "file",
              size: stl.size,
            },
          ],
        });
      }
      if (url.endsWith("/complete")) {
        completionAttempts += 1;
        return completionAttempts === 1
          ? jsonResponse({ error: "internal_error" }, 502)
          : jsonResponse({ resourceId: 1001, version: 2 });
      }
      return new Response(null, { status: 204 });
    });

    await expect(
      uploadResourceSession({
        fetch: fetchMock,
        files: [stl],
        /**
         * Supplies authentication for the upload request.
         *
         * @returns A test authentication token.
         */
        getToken: async () => "token",
        operation: "version",
        resourceId: 1001,
      }),
    ).resolves.toEqual({ resourceId: 1001, version: 2 });
    expect(completionAttempts).toBe(2);
  });

  it("maps stable API codes to localized upload messages", () => {
    expect(
      getUploadErrorTranslation(
        new UploadRequestError("complete", "session_expired"),
      ),
    ).toEqual({ key: "web.resources.upload.expired" });
    expect(
      getUploadErrorTranslation(
        new UploadRequestError("file", "upload_failed", "tool.stl"),
      ),
    ).toEqual({
      key: "web.resources.upload.fileFailure",
      params: { filename: "tool.stl" },
    });
  });
});

/**
 * Builds a lightweight browser-file test fixture.
 *
 * @param name - Fixture filename.
 * @param size - Fixture size in bytes.
 * @param type - Fixture MIME type.
 * @returns A browser-file test fixture.
 */
function file(name: string, size: number, type = "application/octet-stream") {
  return {
    name,
    size,
    type,
    /**
     * Reads zero-filled bytes matching the fixture's declared size.
     *
     * @returns A buffer containing the fixture bytes.
     */
    arrayBuffer: async () => new Uint8Array(size).buffer,
  } as File;
}

/**
 * Builds a JSON response test fixture.
 *
 * @param body - JSON response body.
 * @param status - HTTP response status.
 * @returns A JSON response fixture.
 */
function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
}

describe("image uploads", () => {
  it("reuses an existing exact-byte image", async () => {
    const image = file("history.webp", 3, "image/webp");
    const sha256 = [
      ...new Uint8Array(
        await crypto.subtle.digest("SHA-256", await image.arrayBuffer()),
      ),
    ]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "duplicate_active", imageId: 1000, sha256 }, 409),
    );

    await expect(
      uploadImages({
        files: [image],
        /**
         * Supplies authentication for the upload request.
         *
         * @returns A test authentication token.
         */
        getToken: async () => "token",
        locale: "en-US",
        targetId: 1000,
        targetType: "collection",
      }),
    ).resolves.toEqual({ failed: [], uploaded: [image] });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each(["duplicate_active", "duplicate_admin_deleted"])(
    "explains a logo refused as %s",
    async (code) => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        jsonResponse(
          { error: code, imageId: 1000, sha256: "a".repeat(64) },
          409,
        ),
      );

      await expect(
        uploadImages({
          files: [file("logo.webp", 3, "image/webp")],
          /**
           * Supplies authentication for the upload request.
           *
           * @returns A test authentication token.
           */
          getToken: async () => "token",
          locale: "en-US",
          logo: { height: 64, kind: "logo_light", width: 180 },
          targetId: 1000,
          targetType: "maker",
        }),
      ).rejects.toEqual({ key: "web.admin.makers.logoDuplicate" });
      expect(fetch).toHaveBeenCalledOnce();
    },
  );

  it("enforces the per-operation image limits", () => {
    /**
     * Builds a lightweight WebP file fixture.
     *
     * @param size - Fixture size in bytes.
     * @param name - Fixture filename.
     * @returns A WebP browser-file fixture.
     */
    const image = (size: number, name = "image.webp") =>
      ({ name, size, type: "image/webp" }) as File;

    expect(
      validateImages(
        Array.from({ length: 20 }, (_, index) => image(1, `${index}.webp`)),
      ),
    ).toBeUndefined();
    expect(
      validateImages(
        Array.from({ length: 21 }, (_, index) => image(1, `${index}.webp`)),
      )?.key,
    ).toBe("web.resources.validation.tooManyImages");
    expect(validateImages([image(25 * 1024 * 1024 + 1)])?.key).toBe(
      "web.resources.validation.imageTooLarge",
    );
    expect(
      validateImages(
        Array.from({ length: 9 }, (_, index) =>
          image(25 * 1024 * 1024, `${index}.webp`),
        ),
      )?.key,
    ).toBe("web.resources.validation.sessionTooLarge");
    expect(
      validateImages([file("image.avif", 1, "image/avif")]),
    ).toBeUndefined();
    expect(
      validateResourceUpload([file("image.avif", 1, "image/avif")]),
    ).toBeUndefined();
  });
});

describe("localized upload copy", () => {
  it.each(["en-US", "es-MX"] as const)(
    "formats binary sizes and preserves validation parameters in %s",
    (locale) => {
      expect(formatMiB(25 * 1024 * 1024, locale)).toBe("25 MiB");
      expect(formatMiB(1.5 * 1024 * 1024, locale)).toBe("1.5 MiB");
      expect(
        validateResourceUpload(
          [file("large.pdf", 20 * 1024 * 1024 + 1)],
          [],
          false,
          locale,
        ),
      ).toEqual({
        key: "web.resources.validation.fileTooLarge",
        params: { filename: "large.pdf", maxSize: "20 MiB" },
      });
      const copy = formatTranslation(
        "web.resources.upload.fileTypes",
        {},
        locale,
      );
      for (const type of ["JPEG", "PNG", "WebP"]) expect(copy).toContain(type);
    },
  );

  it("uses the released generic upload failures in both locales", () => {
    const save = getUploadErrorTranslation(new Error("unexpected"));
    const complete = getUploadErrorTranslation(
      new UploadRequestError("complete", "upload_failed"),
    );
    expect(save.key).toBe("web.upload.saveFailed");
    expect(complete.key).toBe("web.upload.finalizationFailure");
    expect(formatTranslation(save.key, {}, "en-US")).toBe(
      "We couldn't save your upload. Try again.",
    );
    expect(formatTranslation(save.key, {}, "es-MX")).toBe(
      "No pudimos guardar tu carga. Inténtalo de nuevo.",
    );
    expect(formatTranslation(complete.key, {}, "en-US")).not.toContain(
      "resource",
    );
    expect(formatTranslation(complete.key, {}, "es-MX")).not.toContain(
      "recurso",
    );
  });
});
