import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const firebaseMocks = vi.hoisted(() => ({
  collection: vi.fn(),
  doc: vi.fn(),
  get: vi.fn(),
  onSnapshot: vi.fn(),
}));

vi.mock("../../config/firebase.js", () => ({
  db: { collection: firebaseMocks.collection },
}));

describe("cache pengguna pada Vercel Functions", () => {
  const originalVercel = process.env.VERCEL;

  beforeEach(() => {
    process.env.VERCEL = "1";
    firebaseMocks.collection.mockReturnValue({
      doc: firebaseMocks.doc,
      onSnapshot: firebaseMocks.onSnapshot,
    });
    firebaseMocks.doc.mockReturnValue({ get: firebaseMocks.get });
    firebaseMocks.get.mockResolvedValue({
      exists: true,
      data: () => ({ uid: "user-1", status: "aktif" }),
    });
  });

  afterEach(() => {
    if (originalVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = originalVercel;
    vi.clearAllMocks();
  });

  it("membaca langsung dari Firestore tanpa membuka snapshot listener", async () => {
    const { getUserFromCache } = await import("./user-cache.js");

    await expect(getUserFromCache("user-1")).resolves.toMatchObject({
      uid: "user-1",
      status: "aktif",
    });
    expect(firebaseMocks.onSnapshot).not.toHaveBeenCalled();
  });
});
