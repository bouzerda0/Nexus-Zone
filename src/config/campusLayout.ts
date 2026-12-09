import type { BuildingNumber } from "@contracts/nexus-map";

export type RowOrientation = "horizontal" | "vertical";

export type FloorplanZoneId =
  | "top-right-vertical"
  | "mid-left-horizontal"
  | "mid-right-horizontal"
  | "bottom-center-vertical"
  | "b2-north"
  | "b2-south";

export interface CampusRowSpec {
  id: string; // e.g., "R19"
  label: string;
  orientation: RowOrientation;
  cols: number;
  rows: number;
  seatCount: number;
  zone: FloorplanZoneId;
}

export interface BuildingFloorplan {
  building: BuildingNumber;
  name: string;
  subtitle: string;
  rows: CampusRowSpec[];
}

export const BUILDING_1_LAYOUT: BuildingFloorplan = {
  building: 1,
  name: "Building 01",
  subtitle: "Main Cluster Floor",
  rows: [
    // Top-Right Vertical Block: R6..R10 (5 vertical double-columns, 2 cols x 6 rows = 12 seats/row)
    { id: "R6", label: "R6", orientation: "vertical", cols: 2, rows: 6, seatCount: 12, zone: "top-right-vertical" },
    { id: "R7", label: "R7", orientation: "vertical", cols: 2, rows: 6, seatCount: 12, zone: "top-right-vertical" },
    { id: "R8", label: "R8", orientation: "vertical", cols: 2, rows: 6, seatCount: 12, zone: "top-right-vertical" },
    { id: "R9", label: "R9", orientation: "vertical", cols: 2, rows: 6, seatCount: 12, zone: "top-right-vertical" },
    { id: "R10", label: "R10", orientation: "vertical", cols: 2, rows: 6, seatCount: 12, zone: "top-right-vertical" },

    // Middle-Left Horizontal Block: R5 down to R1 (5 horizontal double-rows, 7 cols x 2 rows = 14 seats/row)
    { id: "R5", label: "R5", orientation: "horizontal", cols: 7, rows: 2, seatCount: 14, zone: "mid-left-horizontal" },
    { id: "R4", label: "R4", orientation: "horizontal", cols: 7, rows: 2, seatCount: 14, zone: "mid-left-horizontal" },
    { id: "R3", label: "R3", orientation: "horizontal", cols: 7, rows: 2, seatCount: 14, zone: "mid-left-horizontal" },
    { id: "R2", label: "R2", orientation: "horizontal", cols: 7, rows: 2, seatCount: 14, zone: "mid-left-horizontal" },
    { id: "R1", label: "R1", orientation: "horizontal", cols: 7, rows: 2, seatCount: 14, zone: "mid-left-horizontal" },

    // Middle-Right Horizontal Block: R11 down to R16 (6 horizontal double-rows, 7 cols x 2 rows = 14 seats/row)
    { id: "R11", label: "R11", orientation: "horizontal", cols: 7, rows: 2, seatCount: 14, zone: "mid-right-horizontal" },
    { id: "R12", label: "R12", orientation: "horizontal", cols: 7, rows: 2, seatCount: 14, zone: "mid-right-horizontal" },
    { id: "R13", label: "R13", orientation: "horizontal", cols: 7, rows: 2, seatCount: 14, zone: "mid-right-horizontal" },
    { id: "R14", label: "R14", orientation: "horizontal", cols: 7, rows: 2, seatCount: 14, zone: "mid-right-horizontal" },
    { id: "R15", label: "R15", orientation: "horizontal", cols: 7, rows: 2, seatCount: 14, zone: "mid-right-horizontal" },
    { id: "R16", label: "R16", orientation: "horizontal", cols: 7, rows: 2, seatCount: 14, zone: "mid-right-horizontal" },

    // Bottom-Center Vertical Block: R19 (2x7 = 14), R18 (2x12 = 24), R17 (2x11 = 22)
    { id: "R19", label: "R19", orientation: "vertical", cols: 2, rows: 7, seatCount: 14, zone: "bottom-center-vertical" },
    { id: "R18", label: "R18", orientation: "vertical", cols: 2, rows: 12, seatCount: 24, zone: "bottom-center-vertical" },
    { id: "R17", label: "R17", orientation: "vertical", cols: 2, rows: 11, seatCount: 22, zone: "bottom-center-vertical" },
  ],
};

export const BUILDING_2_LAYOUT: BuildingFloorplan = {
  building: 2,
  name: "Building 02",
  subtitle: "Upper Wing Lab",
  rows: [
    // North Wing: 4 horizontal double-rows (6 cols x 2 rows = 12 seats/row)
    { id: "R1", label: "R1", orientation: "horizontal", cols: 6, rows: 2, seatCount: 12, zone: "b2-north" },
    { id: "R2", label: "R2", orientation: "horizontal", cols: 6, rows: 2, seatCount: 12, zone: "b2-north" },
    { id: "R3", label: "R3", orientation: "horizontal", cols: 6, rows: 2, seatCount: 12, zone: "b2-north" },
    { id: "R4", label: "R4", orientation: "horizontal", cols: 6, rows: 2, seatCount: 12, zone: "b2-north" },

    // South Wing: 4 horizontal double-rows (6 cols x 2 rows = 12 seats/row)
    { id: "R5", label: "R5", orientation: "horizontal", cols: 6, rows: 2, seatCount: 12, zone: "b2-south" },
    { id: "R6", label: "R6", orientation: "horizontal", cols: 6, rows: 2, seatCount: 12, zone: "b2-south" },
    { id: "R7", label: "R7", orientation: "horizontal", cols: 6, rows: 2, seatCount: 12, zone: "b2-south" },
    { id: "R8", label: "R8", orientation: "horizontal", cols: 6, rows: 2, seatCount: 12, zone: "b2-south" },
  ],
};

export const CAMPUS_LAYOUT: Record<BuildingNumber, BuildingFloorplan> = {
  1: BUILDING_1_LAYOUT,
  2: BUILDING_2_LAYOUT,
};

export function getBuildingLayout(building: BuildingNumber): BuildingFloorplan {
  return CAMPUS_LAYOUT[building];
}

/**
 * Generates canonical Zone01 Oujda workstation hostname ID: e.g. z1r19s6
 */
export function buildSeatId(
  building: BuildingNumber,
  rowId: string,
  position: number
): string {
  const rowNum = rowId.replace(/^R/i, "").trim();
  return `z${building}r${rowNum}s${position}`.toLowerCase();
}

export function getRowSeatIds(
  building: BuildingNumber,
  row: CampusRowSpec
): string[] {
  return Array.from({ length: row.seatCount }, (_, idx) =>
    buildSeatId(building, row.id, idx + 1)
  );
}

export function getAllBuildingSeatIds(building: BuildingNumber): string[] {
  const layout = getBuildingLayout(building);
  return layout.rows.flatMap((row) => getRowSeatIds(building, row));
}

export function getTotalSeatsForBuilding(building: BuildingNumber): number {
  const layout = getBuildingLayout(building);
  return layout.rows.reduce((sum, row) => sum + row.seatCount, 0);
}

export function getRowsByZone(
  building: BuildingNumber,
  zone: FloorplanZoneId
): CampusRowSpec[] {
  return getBuildingLayout(building).rows.filter((row) => row.zone === zone);
}
