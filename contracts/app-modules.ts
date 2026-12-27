/** Student-facing modules an admin can switch off, with the routes they own. */
export const APP_MODULES = [
  { key: "projects", label: "Projects", pages: /^\/projects?(\/|$)/i, api: /^\/api\/projects(\/|$)/, trpc: null },
  { key: "squads", label: "Squads", pages: /^\/squad(s|-audit-hub)(\/|$)/i, api: null, trpc: "squads" },
  { key: "talents", label: "Talents", pages: /^\/(talents|cohorts)(\/|$)/i, api: null, trpc: "Talents" },
  { key: "piscine", label: "Piscines", pages: /^\/piscines?(\/|$)/i, api: /^\/api\/piscine\//, trpc: "piscineRunner" },
  { key: "spirit", label: "Spirit & Arena", pages: /^\/spirit(-arena)?(\/|$)/i, api: null, trpc: "spirit" },
  { key: "habitat", label: "Habitat", pages: /^\/habitat(\/|$)/i, api: null, trpc: "habitat" },
] as const;

export type AppModuleKey = (typeof APP_MODULES)[number]["key"];
export const APP_MODULE_KEYS = APP_MODULES.map((m) => m.key) as [AppModuleKey, ...AppModuleKey[]];

export interface AppBanner {
  message: string;
  tone: "info" | "warning" | "critical";
}

export interface AppStatus {
  maintenance: { enabled: boolean; message: string };
  banner: AppBanner | null;
  disabledModules: AppModuleKey[];
}

/** App status as seen by one visitor. */
export interface ViewerAppStatus extends AppStatus {
  isAdmin: boolean;
  suspended: boolean;
}

export const DEFAULT_APP_STATUS: AppStatus = {
  maintenance: { enabled: false, message: "" },
  banner: null,
  disabledModules: [],
};
