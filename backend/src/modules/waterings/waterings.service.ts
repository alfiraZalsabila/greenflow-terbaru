import { RealtimeWateringHistoryService } from "./realtime-history.service.js";
import type { WateringResponse } from "./waterings.types.js";

interface WateringStatsResponse {
  totalWaterings: number;
  totalDurationSec: number;
  averageDurationSec: number;
  manualWaterings: number;
  automaticWaterings: number;
  successfulWaterings: number;
  failedWaterings: number;
  averageMoistureChange: number;
}

export interface WateringFilters {
  pemicu?: "otomatis" | "manual";
  from?: string;
  to?: string;
}

const ALL_HISTORY_LIMIT = Number.MAX_SAFE_INTEGER;

/**
 * Watering history is read from the device's RTDB history node.
 * The RTDB records do not currently include lahanId, so a requested lahan is
 * used as the fallback association for this single global device node.
 */
export async function getUnifiedWaterings(
  lahanId?: string,
): Promise<WateringResponse[]> {
  const { waterings } = await RealtimeWateringHistoryService.getHistory({
    lahanId,
    limit: ALL_HISTORY_LIMIT,
    offset: 0,
  });
  return waterings;
}

export class WateringsService {
  static async getWateringsByLahan(
    lahanId: string,
    limit: number = 20,
    offset: number = 0,
    filters: WateringFilters = {},
  ): Promise<{ waterings: WateringResponse[]; total: number }> {
    return RealtimeWateringHistoryService.getHistory({
      lahanId,
      limit,
      offset,
      ...filters,
    });
  }

  static async getAllWaterings(
    limit: number = 20,
    offset: number = 0,
    filters: WateringFilters = {},
  ): Promise<{ waterings: WateringResponse[]; total: number }> {
    return RealtimeWateringHistoryService.getHistory({
      limit,
      offset,
      ...filters,
    });
  }

  static async getWateringsByDevice(
    perangkatId: string,
    limit: number = 20,
  ): Promise<WateringResponse[]> {
    const { waterings } = await RealtimeWateringHistoryService.getHistory({
      perangkatId,
      limit,
      offset: 0,
    });
    return waterings;
  }

  static async getWateringStats(
    lahanId: string,
  ): Promise<WateringStatsResponse> {
    const { waterings: recent } =
      await RealtimeWateringHistoryService.getHistory({
        lahanId,
        limit: 100,
        offset: 0,
      });

    const totalWaterings = recent.length;
    const totalDurationSec = recent.reduce(
      (sum, watering) => sum + watering.durationSec,
      0,
    );
    const manualWaterings = recent.filter(
      (watering) => watering.pemicu === "manual",
    ).length;
    const automaticWaterings = totalWaterings - manualWaterings;
    const moistureChanges = recent.map(
      (watering) => watering.moistureAfterPct - watering.moistureBeforePct,
    );

    return {
      totalWaterings,
      totalDurationSec,
      averageDurationSec:
        totalWaterings > 0
          ? Math.round(totalDurationSec / totalWaterings)
          : 0,
      manualWaterings,
      automaticWaterings,
      successfulWaterings: totalWaterings,
      failedWaterings: 0,
      averageMoistureChange:
        moistureChanges.length > 0
          ? Math.round(
              (moistureChanges.reduce((sum, change) => sum + change, 0) /
                moistureChanges.length) *
                100,
            ) / 100
          : 0,
    };
  }
}
