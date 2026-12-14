import { getDatabase } from "firebase-admin/database";
import { getFirestore } from "firebase-admin/firestore";

import { logger } from "@/lib/logger.js";
import type { WateringResponse } from "./waterings.types.js";

export interface RealtimeHistoryOptions {
  lahanId?: string;
  perangkatId?: string;
  limit?: number;
  offset?: number;
  pemicu?: "otomatis" | "manual";
  from?: string;
  to?: string;
  timezoneOffsetMinutes?: number;
  includeRequester?: boolean;
}

interface RealtimeHistoryEntry {
  id: string;
  watering: WateringResponse;
}

interface ManualRequesterCommand {
  id: string;
  lahanId: string;
  requestedBy: string | null;
  requestedByName: string;
  createdAtMs: number;
}

const commandDb = getFirestore();
const REQUEST_MATCH_WINDOW_MS = 2 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function timestampToMillis(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  if (!isRecord(value)) return null;

  if ("toMillis" in value && typeof value.toMillis === "function") {
    const millis = value.toMillis();
    return Number.isFinite(millis) ? millis : null;
  }
  if ("toDate" in value && typeof value.toDate === "function") {
    const date = value.toDate();
    return date instanceof Date && !Number.isNaN(date.getTime())
      ? date.getTime()
      : null;
  }
  return null;
}

function toFiniteNumber(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseWaktu(value: unknown): Date | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const date = new Date(value.trim().replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? null : date;
}

function toEventDate(data: Record<string, unknown>): Date | null {
  const timestamp = toFiniteNumber(data.ts);
  if (timestamp !== null && timestamp > 0) {
    const date = new Date(timestamp);
    if (!Number.isNaN(date.getTime())) return date;
  }

  return parseWaktu(data.waktu);
}

function toRealtimeWatering(
  id: string,
  value: unknown,
  fallbackLahanId?: string,
  fallbackPerangkatId?: string,
): WateringResponse | null {
  if (!isRecord(value)) return null;

  const eventDate = toEventDate(value);
  if (!eventDate) return null;

  const mode = typeof value.mode === "string" ? value.mode.toLowerCase() : "";
  const durationSec = toFiniteNumber(value.durasi_detik) ?? 0;
  const moistureBeforePct = toFiniteNumber(value.tanah_awal) ?? 0;
  const suhu = toFiniteNumber(value.suhu);

  return {
    id,
    lahanId:
      typeof value.lahanId === "string" ? value.lahanId : fallbackLahanId ?? "",
    perangkatId:
      typeof value.perangkatId === "string"
        ? value.perangkatId
        : fallbackPerangkatId ?? "irigasi",
    pemicu: mode === "manual" ? "manual" : "otomatis",
    dimintaOleh:
      typeof value.dimintaOleh === "string" ? value.dimintaOleh : null,
    namaDimintaOleh:
      typeof value.namaDimintaOleh === "string" ? value.namaDimintaOleh : null,
    startedAt: eventDate.toISOString(),
    endedAt: eventDate.toISOString(),
    durationSec: Math.max(0, durationSec),
    moistureBeforePct,
    moistureAfterPct: toFiniteNumber(value.tanah_akhir) ?? moistureBeforePct,
    ...(suhu === null ? {} : { suhu }),
    status: "selesai",
  };
}

async function getManualRequesterCommands(
  lahanIds: string[],
): Promise<ManualRequesterCommand[]> {
  const snapshots = await Promise.all(
    lahanIds.map((lahanId) =>
      commandDb.collection("commands").where("lahanId", "==", lahanId).get(),
    ),
  );

  return snapshots.flatMap((snapshot) =>
    snapshot.docs.flatMap((doc) => {
      const data = doc.data();
      const createdAtMs = timestampToMillis(data.createdAt);
      const requestedByName =
        typeof data.requestedByName === "string"
          ? data.requestedByName.trim()
          : "";

      if (
        (data.kind !== "on" && data.kind !== "siram") ||
        createdAtMs === null ||
        !requestedByName
      ) {
        return [];
      }

      return [
        {
          id: doc.id,
          lahanId:
            typeof data.lahanId === "string" ? data.lahanId : "",
          requestedBy:
            typeof data.requestedBy === "string" ? data.requestedBy : null,
          requestedByName,
          createdAtMs,
        },
      ];
    }),
  );
}

function attachManualRequesters(
  waterings: WateringResponse[],
  commands: ManualRequesterCommand[],
): WateringResponse[] {
  const usedCommandIds = new Set<string>();

  return waterings.map((watering) => {
    if (
      watering.pemicu !== "manual" ||
      watering.namaDimintaOleh ||
      !watering.lahanId
    ) {
      return watering;
    }

    const eventTime = Date.parse(watering.startedAt);
    if (!Number.isFinite(eventTime)) return watering;

    const command = commands
      .filter((candidate) => {
        const delay = eventTime - candidate.createdAtMs;
        return (
          candidate.lahanId === watering.lahanId &&
          !usedCommandIds.has(candidate.id) &&
          delay >= 0 &&
          delay <= REQUEST_MATCH_WINDOW_MS
        );
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs)[0];

    if (!command) return watering;

    usedCommandIds.add(command.id);
    return {
      ...watering,
      dimintaOleh: command.requestedBy,
      namaDimintaOleh: command.requestedByName,
    };
  });
}

function dateBoundary(
  value: string | undefined,
  endOfDay: boolean,
  timezoneOffsetMinutes: number,
): number {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return Number.NaN;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMidnight = Date.UTC(year, month - 1, day);
  const date = new Date(utcMidnight);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return Number.NaN;
  }

  const localMidnight = utcMidnight + timezoneOffsetMinutes * 60_000;
  return endOfDay ? localMidnight + 24 * 60 * 60 * 1000 - 1 : localMidnight;
}

export function filterAndPaginateRealtimeHistory(
  entries: RealtimeHistoryEntry[],
  options: RealtimeHistoryOptions,
): { waterings: WateringResponse[]; total: number } {
  const timezoneOffsetMinutes =
    options.timezoneOffsetMinutes !== undefined &&
    Number.isFinite(options.timezoneOffsetMinutes) &&
    Math.abs(options.timezoneOffsetMinutes) <= 14 * 60
      ? options.timezoneOffsetMinutes
      : 0;
  const fromMs = dateBoundary(options.from, false, timezoneOffsetMinutes);
  const toMs = dateBoundary(options.to, true, timezoneOffsetMinutes);

  const filtered = entries
    .filter(({ watering }) => {
      if (options.pemicu && watering.pemicu !== options.pemicu) return false;
      if (options.lahanId && watering.lahanId !== options.lahanId) return false;
      if (options.perangkatId && watering.perangkatId !== options.perangkatId) {
        return false;
      }

      const eventMs = Date.parse(watering.startedAt);
      if (!Number.isNaN(fromMs) && eventMs < fromMs) return false;
      if (!Number.isNaN(toMs) && eventMs > toMs) return false;
      return true;
    })
    .sort(
      (a, b) =>
        Date.parse(b.watering.startedAt) - Date.parse(a.watering.startedAt),
    );

  const offset = Math.max(0, options.offset ?? 0);
  const limit = Math.max(1, options.limit ?? 20);
  return {
    waterings: filtered
      .slice(offset, offset + limit)
      .map(({ watering }) => watering),
    total: filtered.length,
  };
}

export class RealtimeWateringHistoryService {
  static async getHistory(
    options: RealtimeHistoryOptions,
  ): Promise<{ waterings: WateringResponse[]; total: number }> {
    const snapshot = await getDatabase().ref("irigasi/riwayat").get();
    const value: unknown = snapshot.val();

    if (value === null) return { waterings: [], total: 0 };
    if (!isRecord(value)) {
      throw new Error("Format data RTDB /irigasi/riwayat tidak valid.");
    }

    const entries: RealtimeHistoryEntry[] = [];
    for (const [id, entry] of Object.entries(value)) {
      const watering = toRealtimeWatering(
        id,
        entry,
        options.lahanId,
        options.perangkatId,
      );
      if (!watering) {
        logger.warn(
          { historyId: id },
          "melewati entri riwayat RTDB dengan format atau waktu yang tidak valid",
        );
        continue;
      }
      entries.push({ id, watering });
    }

    const result = filterAndPaginateRealtimeHistory(entries, options);
    if (!options.includeRequester) return result;

    const lahanIds = [
      ...new Set(
        result.waterings
          .filter(
            (watering) =>
              watering.pemicu === "manual" &&
              !watering.namaDimintaOleh &&
              watering.lahanId,
          )
          .map((watering) => watering.lahanId),
      ),
    ];
    if (lahanIds.length === 0) return result;

    const commands = await getManualRequesterCommands(lahanIds);
    return {
      ...result,
      waterings: attachManualRequesters(result.waterings, commands),
    };
  }
}
