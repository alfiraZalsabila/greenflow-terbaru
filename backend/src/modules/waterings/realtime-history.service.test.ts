import { beforeEach, describe, expect, it, vi } from "vitest";

const firebaseMocks = vi.hoisted(() => ({
  get: vi.fn(),
  ref: vi.fn(),
  firestoreCollection: vi.fn(),
  commandsWhere: vi.fn(),
  commandsGet: vi.fn(),
}));

vi.mock("firebase-admin/database", () => ({
  getDatabase: () => ({ ref: firebaseMocks.ref }),
}));

vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => ({ collection: firebaseMocks.firestoreCollection }),
}));

describe("RealtimeWateringHistoryService", () => {
  beforeEach(() => {
    firebaseMocks.ref.mockReturnValue({ get: firebaseMocks.get });
    firebaseMocks.get.mockReset();
    firebaseMocks.firestoreCollection.mockReturnValue({
      where: firebaseMocks.commandsWhere,
    });
    firebaseMocks.commandsWhere.mockReturnValue({ get: firebaseMocks.commandsGet });
    firebaseMocks.commandsGet.mockResolvedValue({ docs: [] });
  });

  it("reads RTDB history and returns newest entries first", async () => {
    firebaseMocks.get.mockResolvedValue({
      val: () => ({
        "old-entry": {
          ts: Date.parse("2026-12-13T10:00:00.000Z"),
          waktu: "2026-12-13 18:00:00",
          durasi_detik: 5,
          mode: "otomatis",
          tanah_awal: 32,
        },
        "new-entry": {
          ts: Date.parse("2026-12-14T10:00:00.000Z"),
          waktu: "2026-12-14 18:00:00",
          durasi_detik: 15,
          mode: "manual",
          tanah_awal: 0,
          suhu: 27.7,
          alasan: "durasi selesai",
        },
      }),
    });

    const { RealtimeWateringHistoryService } = await import(
      "./realtime-history.service.js"
    );
    const result = await RealtimeWateringHistoryService.getHistory({
      lahanId: "lahan-1",
    });

    expect(firebaseMocks.ref).toHaveBeenCalledWith("irigasi/riwayat");
    expect(result.total).toBe(2);
    expect(result.waterings[0]).toMatchObject({
      id: "new-entry",
      lahanId: "lahan-1",
      pemicu: "manual",
      durationSec: 15,
      moistureBeforePct: 0,
      moistureAfterPct: 0,
      suhu: 27.7,
      status: "selesai",
    });
  });

  it("uses the same RTDB source for the unified watering history", async () => {
    firebaseMocks.get.mockResolvedValue({
      val: () => ({
        "rtdb-entry": {
          ts: Date.parse("2026-12-14T10:00:00.000Z"),
          mode: "manual",
          durasi_detik: 15,
          tanah_awal: 25,
          suhu: 27.7,
        },
      }),
    });

    const { getUnifiedWaterings } = await import("./waterings.service.js");
    const waterings = await getUnifiedWaterings("lahan-1");

    expect(waterings).toHaveLength(1);
    expect(waterings[0]).toMatchObject({
      id: "rtdb-entry",
      lahanId: "lahan-1",
      suhu: 27.7,
    });
  });

  it("applies local date, trigger, and pagination filters", async () => {
    firebaseMocks.get.mockResolvedValue({
      val: () => ({
        "before-range": {
          ts: Date.parse("2026-12-13T15:59:59.000Z"),
          waktu: "2026-12-13 23:59:59",
          durasi_detik: 4,
          mode: "manual",
        },
        "first-match": {
          ts: Date.parse("2026-12-13T16:30:00.000Z"),
          waktu: "2026-12-14 00:30:00",
          durasi_detik: 5,
          mode: "manual",
        },
        "second-match": {
          ts: Date.parse("2026-12-14T02:00:00.000Z"),
          waktu: "2026-12-14 10:00:00",
          durasi_detik: 6,
          mode: "manual",
        },
        "wrong-trigger": {
          ts: Date.parse("2026-12-14T03:00:00.000Z"),
          waktu: "2026-12-14 11:00:00",
          durasi_detik: 7,
          mode: "otomatis",
        },
      }),
    });

    const { RealtimeWateringHistoryService } = await import(
      "./realtime-history.service.js"
    );
    const result = await RealtimeWateringHistoryService.getHistory({
      from: "2026-12-14",
      to: "2026-12-14",
      timezoneOffsetMinutes: -480,
      pemicu: "manual",
      limit: 1,
      offset: 1,
    });

    expect(result.total).toBe(2);
    expect(result.waterings.map(({ id }) => id)).toEqual(["first-match"]);
  });

  it("returns an empty result when the RTDB history node is empty", async () => {
    firebaseMocks.get.mockResolvedValue({ val: () => null });

    const { RealtimeWateringHistoryService } = await import(
      "./realtime-history.service.js"
    );
    await expect(
      RealtimeWateringHistoryService.getHistory({}),
    ).resolves.toEqual({ waterings: [], total: 0 });
  });

  it("attaches the requesting user from a matching manual command", async () => {
    const eventTimestamp = Date.parse("2026-12-14T10:00:15.000Z");
    firebaseMocks.get.mockResolvedValue({
      val: () => ({
        "manual-entry": {
          ts: eventTimestamp,
          mode: "manual",
          durasi_detik: 15,
          tanah_awal: 25,
        },
      }),
    });
    firebaseMocks.commandsGet.mockResolvedValue({
      docs: [
        {
          id: "matching-command",
          data: () => ({
            lahanId: "lahan-1",
            kind: "on",
            requestedBy: "user-1",
            requestedByName: "Budi Santoso",
            createdAt: {
              toMillis: () => eventTimestamp - 15_000,
            },
          }),
        },
        {
          id: "too-old-command",
          data: () => ({
            lahanId: "lahan-1",
            kind: "on",
            requestedBy: "user-2",
            requestedByName: "Pengguna Lain",
            createdAt: {
              toMillis: () => eventTimestamp - 3 * 60_000,
            },
          }),
        },
      ],
    });

    const { RealtimeWateringHistoryService } = await import(
      "./realtime-history.service.js"
    );
    const result = await RealtimeWateringHistoryService.getHistory({
      lahanId: "lahan-1",
      includeRequester: true,
    });

    expect(firebaseMocks.firestoreCollection).toHaveBeenCalledWith("commands");
    expect(result.waterings[0]).toMatchObject({
      id: "manual-entry",
      dimintaOleh: "user-1",
      namaDimintaOleh: "Budi Santoso",
    });
  });
});
