import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ExternalLink,
  Github,
  Globe,
  Link2,
  Linkedin,
  Loader2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  CARD_BIO_MAX,
  CARD_CUSTOM_LINK_LABEL_MAX,
  CARD_CUSTOM_LINKS_MAX,
  CARD_HEADLINE_MAX,
  normalizeOptionalUrlInput,
  sanitizeDisplayHttpUrl,
  validateCardProfileInput,
  type CardCustomLink,
  type CardProfileData,
} from "@/lib/card-profile";

interface ModifyCardModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: (profile: CardProfileData) => void;
  initialProfile: CardProfileData;
  ownerDisplay: {
    firstName: string;
    lastName: string;
    login: string;
    avatarUrl: string | null;
    initials: string;
    cohortLabel: string;
  };
}

export default function ModifyCardModal({
  open,
  onClose,
  onSaved,
  initialProfile,
  ownerDisplay,
}: ModifyCardModalProps) {
  const [headline, setHeadline] = useState("");
  const [bio, setBio] = useState("");
  const [githubUrl, setGithubUrl] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [portfolioUrl, setPortfolioUrl] = useState("");
  const [customLinks, setCustomLinks] = useState<CardCustomLink[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setHeadline(initialProfile.headline ?? "");
    setBio(initialProfile.bio ?? "");
    setGithubUrl(initialProfile.githubUrl ?? "");
    setLinkedinUrl(initialProfile.linkedinUrl ?? "");
    setPortfolioUrl(initialProfile.portfolioUrl ?? "");
    setCustomLinks(
      initialProfile.customLinks.map((item) => ({
        label: item.label,
        url: item.url,
      }))
    );
    setFieldErrors({});
    setSubmitError(null);
    setIsSaving(false);
  }, [open, initialProfile]);

  const previewData = useMemo(() => {
    const cleanGithub = sanitizeDisplayHttpUrl(normalizeOptionalUrlInput(githubUrl));
    const cleanLinkedin = sanitizeDisplayHttpUrl(normalizeOptionalUrlInput(linkedinUrl));
    const cleanPortfolio = sanitizeDisplayHttpUrl(normalizeOptionalUrlInput(portfolioUrl));
    const cleanCustomLinks = customLinks
      .slice(0, CARD_CUSTOM_LINKS_MAX)
      .map((item) => {
        const label = item.label.trim().slice(0, CARD_CUSTOM_LINK_LABEL_MAX);
        const url = sanitizeDisplayHttpUrl(normalizeOptionalUrlInput(item.url));
        return label && url ? { label, url } : null;
      })
      .filter((item): item is CardCustomLink => item !== null);

    return {
      headline: headline.trim(),
      bio: bio.trim(),
      githubUrl: cleanGithub,
      linkedinUrl: cleanLinkedin,
      portfolioUrl: cleanPortfolio,
      customLinks: cleanCustomLinks,
    };
  }, [headline, bio, githubUrl, linkedinUrl, portfolioUrl, customLinks]);

  const handleAddCustomLink = () => {
    if (customLinks.length >= CARD_CUSTOM_LINKS_MAX) return;
    setCustomLinks((prev) => [...prev, { label: "", url: "" }]);
  };

  const handleRemoveCustomLink = (index: number) => {
    setCustomLinks((prev) => prev.filter((_, idx) => idx !== index));
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next[`customLinks.${index}.label`];
      delete next[`customLinks.${index}.url`];
      delete next.customLinks;
      return next;
    });
  };

  const handleCustomLinkChange = (
    index: number,
    field: "label" | "url",
    value: string
  ) => {
    setCustomLinks((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    );
    setFieldErrors((prev) => {
      const key = `customLinks.${index}.${field}`;
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const validation = validateCardProfileInput(
      {
        headline,
        bio,
        githubUrl,
        linkedinUrl,
        portfolioUrl,
        customLinks,
      },
      { allowAutoHttps: true }
    );

    if (!validation.ok || !validation.data) {
      setFieldErrors(validation.fieldErrors);
      setSubmitError("Please fix the highlighted fields before saving.");
      return;
    }

    const token = localStorage.getItem("jwt");
    if (!token) {
      setSubmitError("Your session expired. Please sign in again.");
      return;
    }

    setFieldErrors({});
    setIsSaving(true);
    try {
      const res = await fetch("/api/card-profile", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(validation.data),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        fieldErrors?: Record<string, string>;
        profile?: CardProfileData;
      };

      if (!res.ok || !json.ok || !json.profile) {
        if (json.fieldErrors) setFieldErrors(json.fieldErrors);
        setSubmitError(json.error || "Could not save card changes.");
        return;
      }

      onSaved(json.profile);
      onClose();
    } catch {
      setSubmitError("Network error while saving card. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const hasPreviewSocials = Boolean(
    previewData.githubUrl || previewData.linkedinUrl || previewData.portfolioUrl
  );
  const hasPreviewExtras = Boolean(
    previewData.bio || hasPreviewSocials || previewData.customLinks.length > 0
  );

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-950/40 dark:bg-slate-950/75 backdrop-blur-md"
          onClick={() => !isSaving && onClose()}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 14 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="modify-card-title"
            className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 text-slate-900 dark:text-slate-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 pb-4 mb-5 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 id="modify-card-title" className="text-lg font-bold tracking-tight">
                  Modify Card
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Customize your developer mini-profile visible across Nexus-Zone
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                aria-label="Close modal"
                className="w-8 h-8 rounded-full flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="card-headline"
                      className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Headline / Role
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      {headline.length}/{CARD_HEADLINE_MAX}
                    </span>
                  </div>
                  <input
                    id="card-headline"
                    type="text"
                    maxLength={CARD_HEADLINE_MAX}
                    value={headline}
                    onChange={(e) => {
                      setHeadline(e.target.value);
                      clearFieldError("headline");
                    }}
                    placeholder="Full Stack Developer"
                    className="w-full px-3.5 py-2 rounded-xl text-sm bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-cyan-500 transition-colors"
                  />
                  {fieldErrors.headline && (
                    <p className="text-xs text-rose-500 mt-1">{fieldErrors.headline}</p>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="card-bio"
                      className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Short Bio
                    </label>
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        bio.length > CARD_BIO_MAX
                          ? "text-rose-500 font-semibold"
                          : bio.length >= CARD_BIO_MAX - 20
                          ? "text-amber-500"
                          : "text-slate-400"
                      }`}
                    >
                      {bio.length}/{CARD_BIO_MAX}
                    </span>
                  </div>
                  <textarea
                    id="card-bio"
                    rows={3}
                    maxLength={CARD_BIO_MAX}
                    value={bio}
                    onChange={(e) => {
                      setBio(e.target.value);
                      clearFieldError("bio");
                    }}
                    placeholder="Building low-latency backends and open-source tools."
                    className="w-full px-3.5 py-2 rounded-xl text-sm bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-cyan-500 transition-colors resize-none"
                  />
                  {fieldErrors.bio && (
                    <p className="text-xs text-rose-500 mt-1">{fieldErrors.bio}</p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="card-github"
                      className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      <Github size={13} />
                      GitHub
                    </label>
                    <input
                      id="card-github"
                      type="text"
                      value={githubUrl}
                      onChange={(e) => {
                        setGithubUrl(e.target.value);
                        clearFieldError("githubUrl");
                      }}
                      onBlur={() => setGithubUrl((v) => normalizeOptionalUrlInput(v))}
                      placeholder="https://github.com/username"
                      className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-cyan-500 transition-colors"
                    />
                    {fieldErrors.githubUrl && (
                      <p className="text-[11px] text-rose-500 mt-1">{fieldErrors.githubUrl}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="card-linkedin"
                      className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      <Linkedin size={13} />
                      LinkedIn
                    </label>
                    <input
                      id="card-linkedin"
                      type="text"
                      value={linkedinUrl}
                      onChange={(e) => {
                        setLinkedinUrl(e.target.value);
                        clearFieldError("linkedinUrl");
                      }}
                      onBlur={() => setLinkedinUrl((v) => normalizeOptionalUrlInput(v))}
                      placeholder="https://linkedin.com/in/username"
                      className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-cyan-500 transition-colors"
                    />
                    {fieldErrors.linkedinUrl && (
                      <p className="text-[11px] text-rose-500 mt-1">{fieldErrors.linkedinUrl}</p>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="card-portfolio"
                    className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    <Globe size={13} />
                    Portfolio
                  </label>
                  <input
                    id="card-portfolio"
                    type="text"
                    value={portfolioUrl}
                    onChange={(e) => {
                      setPortfolioUrl(e.target.value);
                      clearFieldError("portfolioUrl");
                    }}
                    onBlur={() => setPortfolioUrl((v) => normalizeOptionalUrlInput(v))}
                    placeholder="https://yourdomain.dev"
                    className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-cyan-500 transition-colors"
                  />
                  {fieldErrors.portfolioUrl && (
                    <p className="text-[11px] text-rose-500 mt-1">{fieldErrors.portfolioUrl}</p>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800">
                  <div className="flex items-center justify-between mb-2.5">
                    <div>
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Custom Links
                      </span>
                      <span className="ml-2 text-[11px] font-mono text-slate-400">
                        {customLinks.length}/{CARD_CUSTOM_LINKS_MAX}
                      </span>
                    </div>
                    {customLinks.length < CARD_CUSTOM_LINKS_MAX && (
                      <button
                        type="button"
                        onClick={handleAddCustomLink}
                        className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border border-cyan-500/20 hover:bg-cyan-500/20 transition-colors"
                      >
                        <Plus size={13} />
                        + Add Link
                      </button>
                    )}
                  </div>

                  {fieldErrors.customLinks && (
                    <p className="text-xs text-rose-500 mb-2">{fieldErrors.customLinks}</p>
                  )}

                  {customLinks.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      Add up to {CARD_CUSTOM_LINKS_MAX} links such as CV, Discord, X, or Demo.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {customLinks.map((item, idx) => (
                        <div key={idx} className="space-y-1">
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              maxLength={CARD_CUSTOM_LINK_LABEL_MAX}
                              value={item.label}
                              onChange={(e) =>
                                handleCustomLinkChange(idx, "label", e.target.value)
                              }
                              placeholder="Label (e.g. CV)"
                              aria-label={`Custom link ${idx + 1} label`}
                              className="w-32 shrink-0 px-2.5 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-cyan-500"
                            />
                            <input
                              type="text"
                              value={item.url}
                              onChange={(e) =>
                                handleCustomLinkChange(idx, "url", e.target.value)
                              }
                              onBlur={() =>
                                handleCustomLinkChange(
                                  idx,
                                  "url",
                                  normalizeOptionalUrlInput(item.url)
                                )
                              }
                              placeholder="https://..."
                              aria-label={`Custom link ${idx + 1} URL`}
                              className="flex-1 min-w-0 px-2.5 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-cyan-500"
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveCustomLink(idx)}
                              aria-label={`Remove link ${idx + 1}`}
                              className="p-2 rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors shrink-0"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                          {(fieldErrors[`customLinks.${idx}.label`] ||
                            fieldErrors[`customLinks.${idx}.url`]) && (
                            <p className="text-[11px] text-rose-500">
                              {fieldErrors[`customLinks.${idx}.label`] ||
                                fieldErrors[`customLinks.${idx}.url`]}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {submitError && (
                  <div className="rounded-xl px-3.5 py-2.5 text-xs bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300">
                    {submitError}
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 flex flex-col">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Live Preview
                  </span>
                  <span className="text-[11px] font-mono text-cyan-600 dark:text-cyan-400">
                    Mini-Profile
                  </span>
                </div>

                <div className="flex-1 rounded-2xl p-5 bg-slate-50/90 dark:bg-slate-950/70 border border-slate-200/90 dark:border-slate-800 flex flex-col items-center text-center justify-center gap-3.5">
                  {ownerDisplay.avatarUrl ? (
                    <img
                      src={ownerDisplay.avatarUrl}
                      alt={ownerDisplay.login}
                      className="w-16 h-16 rounded-2xl object-cover border-2 border-cyan-500/30"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-2xl flex items-center justify-center text-lg font-bold text-white bg-gradient-to-br from-cyan-500 to-sky-700">
                      {ownerDisplay.initials.toUpperCase()}
                    </div>
                  )}

                  <div>
                    <p className="text-base font-bold text-slate-900 dark:text-white">
                      {ownerDisplay.firstName} {ownerDisplay.lastName}
                    </p>
                    {previewData.headline && (
                      <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mt-0.5 truncate max-w-[230px]">
                        {previewData.headline}
                      </p>
                    )}
                    <p className="text-xs font-mono text-cyan-600 dark:text-cyan-400 mt-1">
                      @{ownerDisplay.login}
                    </p>
                    <span className="mt-2 inline-flex items-center px-3 py-0.5 rounded-full text-[11px] font-semibold bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-500/30">
                      {ownerDisplay.cohortLabel}
                    </span>
                  </div>

                  {hasPreviewExtras && (
                    <>
                      <div className="w-full h-px bg-slate-200 dark:bg-slate-800" />

                      {previewData.bio && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-[250px] break-words">
                          {previewData.bio}
                        </p>
                      )}

                      {hasPreviewSocials && (
                        <div className="flex items-center justify-center gap-2.5">
                          {previewData.githubUrl && (
                            <span className="p-2 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                              <Github size={15} />
                            </span>
                          )}
                          {previewData.linkedinUrl && (
                            <span className="p-2 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                              <Linkedin size={15} />
                            </span>
                          )}
                          {previewData.portfolioUrl && (
                            <span className="p-2 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                              <Globe size={15} />
                            </span>
                          )}
                        </div>
                      )}

                      {previewData.customLinks.length > 0 && (
                        <div className="flex flex-wrap items-center justify-center gap-1.5">
                          {previewData.customLinks.map((link, idx) => (
                            <span
                              key={`${link.label}-${idx}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                            >
                              <Link2 size={11} className="text-cyan-500" />
                              {link.label}
                              <ExternalLink size={10} className="opacity-60" />
                            </span>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              <div className="lg:col-span-12 flex items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSaving}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors disabled:opacity-60"
                >
                  {isSaving && <Loader2 size={14} className="animate-spin" />}
                  {isSaving ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
