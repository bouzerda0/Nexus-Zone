import "dotenv/config";

const GQL_ENDPOINT = "https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql";

const INTROSPECTION_QUERY = `
  query IntrospectPresenceSchema {
    __schema {
      queryType {
        name
        fields {
          name
          description
        }
      }
      types {
        name
        kind
        fields {
          name
        }
      }
    }
  }
`;

const KEYWORDS_REGEX =
  /cluster|seat|workstation|machine|presence|map|building|room|host|online|computer|station|desk|floor|location/i;

interface IntrospectionResponse {
  data?: {
    __schema?: {
      queryType?: {
        name: string;
        fields: Array<{ name: string; description: string | null }>;
      };
      types?: Array<{
        name: string;
        kind: string;
        fields: Array<{ name: string }> | null;
      }>;
    };
  };
  errors?: Array<{ message: string }>;
}

async function main(): Promise<void> {
  const token = (process.env.ZONE01_JWT || process.env.JWT || "").trim();
  if (!token) {
    console.error(
      "[check-gql-schema] Missing ZONE01_JWT in environment (.env). Set ZONE01_JWT=<your_zone01_token> and re-run."
    );
    process.exit(1);
  }

  console.log(`[check-gql-schema] Introspecting ${GQL_ENDPOINT}...`);

  const response = await fetch(GQL_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query: INTROSPECTION_QUERY }),
  });

  console.log(`[check-gql-schema] HTTP Status: ${response.status}`);

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    console.error(
      `[check-gql-schema] Request failed (HTTP ${response.status}): ${body.slice(0, 300)}`
    );
    process.exit(1);
  }

  const json = (await response.json()) as IntrospectionResponse;
  if (json.errors?.length) {
    console.warn("[check-gql-schema] GraphQL errors:", json.errors);
  }

  const schema = json.data?.__schema;
  if (!schema) {
    console.warn(
      "[check-gql-schema] Schema introspection returned empty data (introspection may be disabled on Hasura)."
    );
    return;
  }

  const allQueryFields = schema.queryType?.fields ?? [];
  const matchingQueryFields = allQueryFields.filter((f) =>
    KEYWORDS_REGEX.test(f.name)
  );

  console.log(
    `[check-gql-schema] Total root query fields: ${allQueryFields.length}, matching campus/presence keywords: ${matchingQueryFields.length}`
  );

  if (matchingQueryFields.length > 0) {
    console.log("\nMatching Query Fields:");
    for (const field of matchingQueryFields) {
      console.log(
        `  - ${field.name}${field.description ? ` (${field.description})` : ""}`
      );
    }
  } else {
    console.log(
      "\nNo workstation/cluster/presence tables exposed via Hasura GraphQL root query (RSC /map endpoint remains required)."
    );
  }

  const matchingTypes = (schema.types ?? []).filter(
    (t) =>
      !t.name.startsWith("__") &&
      (KEYWORDS_REGEX.test(t.name) ||
        (t.fields ?? []).some((f) => KEYWORDS_REGEX.test(f.name)))
  );

  if (matchingTypes.length > 0) {
    console.log(`\nMatching GraphQL Types (${matchingTypes.length}):`);
    for (const t of matchingTypes) {
      const matchedFields = (t.fields ?? [])
        .map((f) => f.name)
        .filter((name) => KEYWORDS_REGEX.test(name));
      console.log(
        `  - ${t.name} [${t.kind}]${matchedFields.length ? ` -> fields: ${matchedFields.join(", ")}` : ""}`
      );
    }
  }
}

main().catch((err) => {
  console.error(
    "[check-gql-schema] Fatal error:",
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
