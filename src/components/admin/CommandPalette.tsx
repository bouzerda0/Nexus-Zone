import { useEffect, useState } from "react";
import { FileText, RefreshCw, User } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/providers/trpc";
import { humanize } from "./format";
import { SECTIONS } from "./sections";
import { useAdminParams } from "./useAdminParams";
import { useDiscordSync } from "./useDiscordSync";

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { goTo } = useAdminParams();
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const sync = useDiscordSync();
  const results = trpc.admin.operations.search.useQuery({ term }, { enabled: open && term.length >= 2 });

  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(text.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      onOpenChange(!open);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  const run = (action: () => void) => () => {
    onOpenChange(false);
    setText("");
    action();
  };
  const matches = (label: string) => label.toLowerCase().includes(text.trim().toLowerCase());
  const sections = SECTIONS.filter((section) => matches(section.label));
  const found = term.length >= 2 ? results.data : undefined;
  const searching = text.trim().length >= 2 && (term !== text.trim() || results.isFetching);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="overflow-hidden p-0" showCloseButton={false}>
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">Search users and content, or jump to a section</DialogDescription>
        <Command shouldFilter={false}>
          <CommandInput className="outline-none focus-visible:outline-none" placeholder="Search users, content or sections" value={text} onValueChange={setText} />
          <CommandList className="max-h-96">
            <CommandEmpty>{searching ? "Searching..." : results.error ? results.error.message : "No results."}</CommandEmpty>
            {sections.length > 0 && (
              <CommandGroup heading="Sections">
                {sections.map(({ key, label, icon: Icon }) => (
                  <CommandItem key={key} value={`section-${key}`} onSelect={run(() => goTo(key))}>
                    <Icon /> {label}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {matches("Sync Discord now") && (
              <CommandGroup heading="Actions">
                <CommandItem value="sync" onSelect={run(() => sync.mutate())}>
                  <RefreshCw /> Sync Discord now
                </CommandItem>
              </CommandGroup>
            )}
            {found && found.people.length > 0 && (
              <CommandGroup heading="Users">
                {found.people.map((person) => (
                  <CommandItem key={person.id} value={`user-${person.id}`} onSelect={run(() => goTo("users", { open: String(person.id) }))}>
                    <User /> {person.login}
                    <span className="truncate text-muted-foreground">{person.email}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {found && found.content.length > 0 && (
              <CommandGroup heading="Content">
                {found.content.map((item) => (
                  <CommandItem key={`${item.module}-${item.id}`} value={`${item.module}-${item.id}`} onSelect={run(() => goTo("content", { module: item.module, open: item.id }))}>
                    <FileText /> <span className="truncate">{item.title}</span>
                    <span className="ml-auto shrink-0 text-muted-foreground">{humanize(item.module.replace("-", " "))}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
