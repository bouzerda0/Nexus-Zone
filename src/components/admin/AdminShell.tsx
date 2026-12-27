import { useState } from "react";
import { ExternalLink, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { CommandPalette } from "./CommandPalette";
import { RANGE_LABELS, RANGES, type AdminOutputs } from "./format";
import { SECTIONS } from "./sections";
import { FilterSelect } from "./ui";
import { useAdminParams } from "./useAdminParams";

const COLLAPSED_KEY = "nexus-admin-sidebar-collapsed";
const GROUPS = [...new Set(SECTIONS.map((section) => section.group))];

function Navigation({ active, collapsed, onSelect }: { active: string; collapsed?: boolean; onSelect: (key: string) => void }) {
  return (
    <nav aria-label="Admin sections" className="flex-1 space-y-5 overflow-y-auto p-3">
      {GROUPS.map((group) => (
        <div key={group}>
          {!collapsed && <p className="mb-1 px-2 text-xs text-muted-foreground">{group}</p>}
          {SECTIONS.filter((section) => section.group === group).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              title={collapsed ? label : undefined}
              aria-label={label}
              aria-current={key === active ? "page" : undefined}
              onClick={() => onSelect(key)}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
                collapsed && "justify-center",
                key === active && "bg-primary/15 font-medium text-foreground"
              )}
            >
              <Icon className={cn("size-4 shrink-0", key === active && "text-primary")} aria-hidden />
              {!collapsed && label}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}

export function AdminShell({ session, onLogout }: { session: AdminOutputs["session"]; onLogout: () => void }) {
  const { tab, range, goTo, update } = useAdminParams();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === "true");
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const section = SECTIONS.find((item) => item.key === tab) ?? SECTIONS[0]!;
  const ActiveSection = section.component;

  const toggleCollapsed = () => {
    localStorage.setItem(COLLAPSED_KEY, String(!collapsed));
    setCollapsed(!collapsed);
  };

  return (
    <div className="flex min-h-screen bg-background">
      <aside className={cn("sticky top-0 hidden h-screen shrink-0 flex-col border-r bg-card lg:flex", collapsed ? "w-16" : "w-56")}>
        <div className={cn("flex h-14 items-center gap-2 border-b px-4 font-semibold", collapsed && "justify-center px-0")}>
          <Shield className="size-5 shrink-0 text-primary" aria-hidden />
          {!collapsed && "Nexus admin"}
        </div>
        <Navigation active={section.key} collapsed={collapsed} onSelect={goTo} />
        <div className="border-t p-3">
          <Button variant="ghost" size="sm" className="w-full" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={toggleCollapsed}>
            {collapsed ? <PanelLeftOpen /> : <><PanelLeftClose /> Collapse</>}
          </Button>
        </div>
      </aside>

      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="left" className="w-64 gap-0 bg-card p-0">
          <SheetTitle className="flex h-14 items-center gap-2 border-b px-4 text-base">
            <Shield className="size-5 text-primary" aria-hidden /> Nexus admin
          </SheetTitle>
          <SheetDescription className="sr-only">Admin sections</SheetDescription>
          <Navigation
            active={section.key}
            onSelect={(key) => {
              setMenuOpen(false);
              goTo(key);
            }}
          />
        </SheetContent>
      </Sheet>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background px-3 sm:px-5">
          <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
            <Menu />
          </Button>
          <h1 className="truncate font-semibold">{section.label}</h1>
          <div className="ml-auto flex items-center gap-2">
            {section.hasRange && (
              <FilterSelect
                label="Date range"
                value={range}
                options={RANGES.map((value) => ({ value, label: RANGE_LABELS[value] }))}
                onChange={(value) => update({ range: value })}
              />
            )}
            <Button variant="outline" size="sm" aria-label="Search" onClick={() => setPaletteOpen(true)}>
              <Search />
              <span className="hidden text-muted-foreground md:inline">Search</span>
              <kbd className="hidden text-xs text-muted-foreground md:inline">Ctrl K</kbd>
            </Button>
            <Button asChild variant="ghost" size="icon-sm" className="hidden sm:inline-flex">
              <a href="/hub" target="_blank" rel="noreferrer" aria-label="Open the student app">
                <ExternalLink />
              </a>
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Sign out" title={`Sign out ${session.email}`} onClick={onLogout}>
              <LogOut />
            </Button>
          </div>
        </header>
        <main className="mx-auto max-w-[100rem] p-3 sm:p-5">
          {!session.databaseConnected && (
            <p role="alert" className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm">
              No database is connected, so every number here is empty and changes are not saved. Set DATABASE_URL on the server.
            </p>
          )}
          <ActiveSection key={section.key} />
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
