import type { ComponentType } from "react";
import { Activity, BellRing, ChartLine, Eraser, LayoutDashboard, Layers, ScrollText, Server, SlidersHorizontal, Users as UsersIcon, type LucideIcon } from "lucide-react";
import { Announcements } from "./Announcements";
import { Audit } from "./Audit";
import { Content } from "./Content";
import { Controls } from "./Controls";
import { Hygiene } from "./Hygiene";
import { Insights } from "./Insights";
import { Overview } from "./Overview";
import { System } from "./System";
import { Traffic } from "./Traffic";
import { Users } from "./Users";

export interface Section {
  key: string;
  label: string;
  group: "Monitor" | "Manage" | "Operate";
  icon: LucideIcon;
  component: ComponentType;
  hasRange?: boolean;
}

export const SECTIONS: readonly Section[] = [
  { key: "overview", label: "Overview", group: "Monitor", icon: LayoutDashboard, component: Overview, hasRange: true },
  { key: "traffic", label: "Traffic", group: "Monitor", icon: ChartLine, component: Traffic, hasRange: true },
  { key: "insights", label: "Engagement", group: "Monitor", icon: Activity, component: Insights, hasRange: true },
  { key: "users", label: "Users", group: "Manage", icon: UsersIcon, component: Users },
  { key: "content", label: "Content", group: "Manage", icon: Layers, component: Content },
  { key: "announcements", label: "Announcements", group: "Manage", icon: BellRing, component: Announcements },
  { key: "controls", label: "App controls", group: "Operate", icon: SlidersHorizontal, component: Controls },
  { key: "hygiene", label: "Data cleanup", group: "Operate", icon: Eraser, component: Hygiene },
  { key: "system", label: "System health", group: "Operate", icon: Server, component: System },
  { key: "audit", label: "Audit log", group: "Operate", icon: ScrollText, component: Audit },
];
