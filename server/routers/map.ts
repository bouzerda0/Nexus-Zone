import { z } from "zod";
import { authedQuery, createRouter } from "../middleware.js";
import { getLiveMapForBuilding } from "../lib/nexus-map.js";
import type { BuildingNumber } from "../../contracts/nexus-map.js";

export const mapRouter = createRouter({
  getLiveMap: authedQuery
    .input(
      z.object({
        building: z.union([z.literal(1), z.literal(2)]),
      })
    )
    .query(async ({ input }) => {
      return getLiveMapForBuilding(input.building as BuildingNumber);
    }),
});
