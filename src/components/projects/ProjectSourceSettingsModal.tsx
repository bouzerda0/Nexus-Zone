import { useEffect, useState, type FormEvent } from "react";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";
import {
  DEFAULT_PROJECTS_URL_TEMPLATE,
  normalizeGithubSubjectTemplate,
  validateProjectsUrlTemplate,
} from "@/lib/projects";
import {
  fetchProjectSourceConfig,
  saveProjectSourceConfig,
} from "@/hooks/useProjects";

interface ProjectSourceSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function ProjectSourceSettingsModal({
  isOpen,
  onClose,
  onSaved,
}: ProjectSourceSettingsModalProps) {
  const [template, setTemplate] = useState(DEFAULT_PROJECTS_URL_TEMPLATE);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [hasGithubToken, setHasGithubToken] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setIsLoading(true);
    setErrorMessage(null);

    void fetchProjectSourceConfig()
      .then((res) => {
        if (!active) return;
        if (res.ok && res.config) {
          setTemplate(
            res.config.isDefaultPlaceholder
              ? ""
              : res.config.template
          );
          setHasGithubToken(res.config.hasGithubToken);
          setUpdatedAt(res.config.updatedAt);
        } else {
          setErrorMessage(res.error || "Unable to load current source settings.");
        }
        setIsLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setErrorMessage("Unable to load current source settings.");
        setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen]);

  const previewNormalization = normalizeGithubSubjectTemplate(template);

  if (!isOpen) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const validation = validateProjectsUrlTemplate(template);
    if (!validation.valid) {
      setErrorMessage(validation.error);
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);
    const res = await saveProjectSourceConfig(validation.template);
    setIsSaving(false);

    if (!res.ok) {
      setErrorMessage(res.error || "Failed to save source URL.");
      return;
    }

    toast.success("Project subject source updated and cache refreshed.");
    onSaved();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="projects-source-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D1322] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200/80 dark:border-white/[0.08]">
          <div>
            <h2
              id="projects-source-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-white"
            >
              Projects Subject Source
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Swap the GitHub endpoint template used for all project READMEs without redeploying.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close source settings"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {isLoading ? (
            <div className="flex items-center gap-2 py-6 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span>Loading current configuration...</span>
            </div>
          ) : (
            <>
              <div>
                <label
                  htmlFor="projects-github-template-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  GitHub URL or Raw Template
                </label>
                <input
                  id="projects-github-template-input"
                  type="text"
                  value={template}
                  onChange={(e) => setTemplate(e.target.value)}
                  placeholder="https://github.com/01-edu/public/tree/master/subjects or raw URL with {slug}"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-950/70 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                  Paste any <span className="font-mono">github.com</span> repo/folder URL or a{" "}
                  <span className="font-mono">raw.githubusercontent.com</span> template with{" "}
                  <span className="font-mono">{"{slug}"}</span>. Leave blank to clear.
                </p>
                {previewNormalization.valid &&
                  !previewNormalization.isPlaceholder &&
                  previewNormalization.autoConverted && (
                    <div className="mt-2 px-3 py-2 rounded-lg border border-indigo-500/20 bg-indigo-500/5 text-[11px] font-mono text-indigo-700 dark:text-indigo-300 break-all">
                      Normalized: {previewNormalization.template}
                    </div>
                  )}
              </div>

              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-1">
                <span>
                  GitHub token: {hasGithubToken ? "Configured on server" : "Not set (public repos)"}
                </span>
                {updatedAt && (
                  <span className="font-mono tabular-nums">
                    Updated {new Date(updatedAt).toLocaleDateString()}
                  </span>
                )}
              </div>

              {errorMessage && (
                <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                  {errorMessage}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {isSaving && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
                  <span>Save Endpoint</span>
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
