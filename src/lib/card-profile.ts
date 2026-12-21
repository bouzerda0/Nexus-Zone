export const CARD_HEADLINE_MAX = 60;
export const CARD_BIO_MAX = 160;
export const CARD_URL_MAX = 255;
export const CARD_CUSTOM_LINK_LABEL_MAX = 24;
export const CARD_CUSTOM_LINKS_MAX = 4;

export interface CardCustomLink {
  label: string;
  url: string;
}

export interface CardProfileData {
  userLogin: string;
  headline: string | null;
  bio: string | null;
  githubUrl: string | null;
  linkedinUrl: string | null;
  portfolioUrl: string | null;
  customLinks: CardCustomLink[];
  updatedAt: string | null;
}

export interface CardProfileFormInput {
  headline?: string | null;
  bio?: string | null;
  githubUrl?: string | null;
  linkedinUrl?: string | null;
  portfolioUrl?: string | null;
  customLinks?: Array<{ label?: string | null; url?: string | null }> | null;
}

export interface CardProfileValidationResult {
  ok: boolean;
  data?: {
    headline: string | null;
    bio: string | null;
    githubUrl: string | null;
    linkedinUrl: string | null;
    portfolioUrl: string | null;
    customLinks: CardCustomLink[];
  };
  fieldErrors: Record<string, string>;
}

const HAS_SCHEME_RE = /^[a-zA-Z][a-zA-Z\d+.-]*:/;

export function normalizeCardUserLogin(login: string): string {
  return login.trim().toLowerCase();
}

export function normalizeOptionalUrlInput(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  if (HAS_SCHEME_RE.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  return `https://${trimmed}`;
}

export function validateStrictHttpUrl(
  raw: string | null | undefined,
  options?: { allowAutoHttps?: boolean }
): { ok: true; value: string | null } | { ok: false; error: string } {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return { ok: true, value: null };

  const candidate = options?.allowAutoHttps
    ? normalizeOptionalUrlInput(trimmed)
    : trimmed;

  if (candidate.length > CARD_URL_MAX) {
    return { ok: false, error: `URL must be ${CARD_URL_MAX} characters or fewer.` };
  }

  if (!/^https?:\/\//i.test(candidate)) {
    return { ok: false, error: "URL must start with http:// or https://." };
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "Only http:// and https:// URLs are allowed." };
    }
    if (!parsed.hostname || !parsed.hostname.includes(".")) {
      return { ok: false, error: "Enter a valid website domain." };
    }
    return { ok: true, value: parsed.toString() };
  } catch {
    return { ok: false, error: "Enter a valid http:// or https:// URL." };
  }
}

export function sanitizeDisplayHttpUrl(raw: string | null | undefined): string | null {
  const res = validateStrictHttpUrl(raw, { allowAutoHttps: false });
  return res.ok ? res.value : null;
}

export function validateCardProfileInput(
  input: CardProfileFormInput,
  options?: { allowAutoHttps?: boolean }
): CardProfileValidationResult {
  const fieldErrors: Record<string, string> = {};
  const allowAutoHttps = options?.allowAutoHttps ?? false;

  const rawHeadline = typeof input.headline === "string" ? input.headline.trim() : "";
  if (rawHeadline.length > CARD_HEADLINE_MAX) {
    fieldErrors.headline = `Headline must be ${CARD_HEADLINE_MAX} characters or fewer.`;
  }

  const rawBio = typeof input.bio === "string" ? input.bio.trim() : "";
  if (rawBio.length > CARD_BIO_MAX) {
    fieldErrors.bio = `Bio must be ${CARD_BIO_MAX} characters or fewer.`;
  }

  const githubCheck = validateStrictHttpUrl(input.githubUrl, { allowAutoHttps });
  if (!githubCheck.ok) fieldErrors.githubUrl = githubCheck.error;

  const linkedinCheck = validateStrictHttpUrl(input.linkedinUrl, { allowAutoHttps });
  if (!linkedinCheck.ok) fieldErrors.linkedinUrl = linkedinCheck.error;

  const portfolioCheck = validateStrictHttpUrl(input.portfolioUrl, { allowAutoHttps });
  if (!portfolioCheck.ok) fieldErrors.portfolioUrl = portfolioCheck.error;

  const rawCustomLinks = Array.isArray(input.customLinks) ? input.customLinks : [];
  if (rawCustomLinks.length > CARD_CUSTOM_LINKS_MAX) {
    fieldErrors.customLinks = `You can add at most ${CARD_CUSTOM_LINKS_MAX} custom links.`;
  }

  const sanitizedCustomLinks: CardCustomLink[] = [];
  rawCustomLinks.slice(0, CARD_CUSTOM_LINKS_MAX).forEach((item, index) => {
    const label = typeof item?.label === "string" ? item.label.trim() : "";
    const urlRaw = typeof item?.url === "string" ? item.url.trim() : "";

    if (!label && !urlRaw) {
      return;
    }

    if (!label) {
      fieldErrors[`customLinks.${index}.label`] = "Label is required.";
    } else if (label.length > CARD_CUSTOM_LINK_LABEL_MAX) {
      fieldErrors[`customLinks.${index}.label`] =
        `Label must be ${CARD_CUSTOM_LINK_LABEL_MAX} characters or fewer.`;
    }

    const urlCheck = validateStrictHttpUrl(urlRaw, { allowAutoHttps });
    if (!urlRaw) {
      fieldErrors[`customLinks.${index}.url`] = "URL is required.";
    } else if (!urlCheck.ok) {
      fieldErrors[`customLinks.${index}.url`] = urlCheck.error;
    }

    if (label && label.length <= CARD_CUSTOM_LINK_LABEL_MAX && urlCheck.ok && urlCheck.value) {
      sanitizedCustomLinks.push({ label, url: urlCheck.value });
    }
  });

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  return {
    ok: true,
    data: {
      headline: rawHeadline || null,
      bio: rawBio || null,
      githubUrl: githubCheck.ok ? githubCheck.value : null,
      linkedinUrl: linkedinCheck.ok ? linkedinCheck.value : null,
      portfolioUrl: portfolioCheck.ok ? portfolioCheck.value : null,
      customLinks: sanitizedCustomLinks,
    },
    fieldErrors: {},
  };
}

export function createEmptyCardProfile(userLogin: string): CardProfileData {
  return {
    userLogin: normalizeCardUserLogin(userLogin),
    headline: null,
    bio: null,
    githubUrl: null,
    linkedinUrl: null,
    portfolioUrl: null,
    customLinks: [],
    updatedAt: null,
  };
}

export function sanitizeStoredCardProfile(
  userLogin: string,
  row: Partial<CardProfileData> | null | undefined
): CardProfileData {
  if (!row) return createEmptyCardProfile(userLogin);

  const headline =
    typeof row.headline === "string" && row.headline.trim()
      ? row.headline.trim().slice(0, CARD_HEADLINE_MAX)
      : null;
  const bio =
    typeof row.bio === "string" && row.bio.trim()
      ? row.bio.trim().slice(0, CARD_BIO_MAX)
      : null;

  const customLinks: CardCustomLink[] = Array.isArray(row.customLinks)
    ? row.customLinks
        .slice(0, CARD_CUSTOM_LINKS_MAX)
        .map((item) => {
          const label = typeof item?.label === "string" ? item.label.trim().slice(0, CARD_CUSTOM_LINK_LABEL_MAX) : "";
          const url = sanitizeDisplayHttpUrl(item?.url);
          return label && url ? { label, url } : null;
        })
        .filter((item): item is CardCustomLink => item !== null)
    : [];

  return {
    userLogin: normalizeCardUserLogin(row.userLogin || userLogin),
    headline,
    bio,
    githubUrl: sanitizeDisplayHttpUrl(row.githubUrl),
    linkedinUrl: sanitizeDisplayHttpUrl(row.linkedinUrl),
    portfolioUrl: sanitizeDisplayHttpUrl(row.portfolioUrl),
    customLinks,
    updatedAt: row.updatedAt ? String(row.updatedAt) : null,
  };
}
