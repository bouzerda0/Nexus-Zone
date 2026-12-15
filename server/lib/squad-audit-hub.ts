import { env } from "./env.js";
import { isIntraJwtErrorMessage } from "./audit-notifications.js";
import {
  normalizeHubGraphqlData,
  type RawHubGraphqlData,
  type SquadAuditHubData,
} from "../../src/lib/squad-audit-hub.js";

function buildHubQuery(nowIso: string, quoteStatus: boolean): string {
  const statusClause = quoteStatus ? `{ _eq: "setup" }` : `{ _eq: setup }`;
  return `
    query SquadAuditHub {
      openSquads: group(
        where: { status: ${statusClause} }
        order_by: { createdAt: desc }
        limit: 100
      ) {
        id
        captainLogin
        createdAt
        object {
          name
          type
        }
        members {
          userLogin
        }
      }
      liveAudits: audit(
        where: { grade: { _is_null: true }, endAt: { _gt: "${nowIso}" } }
        order_by: { endAt: asc }
        limit: 100
      ) {
        id
        auditorLogin
        endAt
        group {
          captainLogin
          object {
            name
          }
        }
      }
      upAgg: transaction_aggregate(where: { type: { _eq: "up" } }) {
        aggregate {
          sum {
            amount
          }
        }
      }
      downAgg: transaction_aggregate(where: { type: { _eq: "down" } }) {
        aggregate {
          sum {
            amount
          }
        }
      }
      user {
        totalUp
        totalDown
      }
    }
  `;
}

export async function fetchSquadAuditHubFromIntra(params: {
  intraJwt: string;
  intraDomain?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  nowMs?: number;
}): Promise<
  | { ok: true; data: SquadAuditHubData }
  | { ok: false; status: number; stale: boolean; error: string }
> {
  const token = params.intraJwt.trim();
  if (!token) {
    return { ok: false, status: 401, stale: true, error: "Missing Zone01 token." };
  }

  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const baseDomain = (
    params.intraDomain ||
    process.env.INTRA_DOMAIN ||
    env.intraDomain ||
    "https://learn.zone01oujda.ma"
  ).replace(/\/$/, "");
  const endpoint = `${baseDomain}/api/graphql-engine/v1/graphql`;
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const runGraphql = async (query: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const onAbort = () => controller.abort();
    params.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const res = await fetchFn(endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ query }),
      });

      if (res.status === 401 || res.status === 403) {
        return { httpStatus: res.status, json: null as Record<string, unknown> | null };
      }

      if (!res.ok) {
        throw new Error(`Zone01 GraphQL returned HTTP ${res.status}`);
      }

      const json = (await res.json()) as Record<string, unknown>;
      return { httpStatus: res.status, json };
    } finally {
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onAbort);
    }
  };

  try {
    let { httpStatus, json } = await runGraphql(buildHubQuery(nowIso, false));
    if (httpStatus === 401 || httpStatus === 403) {
      return {
        ok: false,
        status: 401,
        stale: true,
        error: "Zone01 session expired or unauthorized.",
      };
    }

    let errors = Array.isArray(json?.errors)
      ? (json.errors as Array<{ message?: string }>)
      : [];

    if (
      errors.length > 0 &&
      errors.some((e) => {
        const msg = String(e?.message || "").toLowerCase();
        return msg.includes("setup") || msg.includes("enum") || msg.includes("string");
      })
    ) {
      const retry = await runGraphql(buildHubQuery(nowIso, true));
      httpStatus = retry.httpStatus;
      json = retry.json;
      if (httpStatus === 401 || httpStatus === 403) {
        return {
          ok: false,
          status: 401,
          stale: true,
          error: "Zone01 session expired or unauthorized.",
        };
      }
      errors = Array.isArray(json?.errors)
        ? (json.errors as Array<{ message?: string }>)
        : [];
    }

    if (errors.length > 0) {
      const msg = errors.map((e) => e?.message || "GraphQL error").join("; ");
      const stale = isIntraJwtErrorMessage(msg);
      return {
        ok: false,
        status: stale ? 401 : 502,
        stale,
        error: msg,
      };
    }

    const rawData = (json?.data ?? {}) as RawHubGraphqlData;
    return {
      ok: true,
      data: normalizeHubGraphqlData(rawData, nowMs),
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      stale: false,
      error: err instanceof Error ? err.message : "Failed to reach Zone01 GraphQL.",
    };
  }
}
