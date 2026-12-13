const TOKEN_KEY = "auth_token";

export function setAuthToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function clearAuthToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export async function authenticatedFetch(
  url: RequestInfo | URL,
  options: RequestInit = {}
): Promise<Response> {
  const token = getAuthToken();
  
  const headers = new Headers(options.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  console.log(`[API CLIENT] 🚀 Requesting API: ${url}`);
  console.log(`[API CLIENT] 🔑 Auth Header Attached: ${!!token}`);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort(new DOMException(`Request to ${url} timed out after 5s`, "AbortError"));
    console.error(`[API CLIENT] ⏱️ Timeout: Request to ${url} took longer than 5 seconds.`);
  }, 5000);

  const newOptions: RequestInit = {
    ...options,
    headers,
    signal: controller.signal
  };

  try {
    const response = await fetch(url, newOptions);
    clearTimeout(timeoutId);

    console.log(`[API CLIENT] 📥 Received Response from ${url} | Status: ${response.status}`);

    if (!response.ok) {
      const clonedResponse = response.clone();
      const errorText = await clonedResponse.text().catch(() => "Unable to read error body");
      console.error(`[API CLIENT] ❌ Error ${response.status}:`, errorText);
    }

    if (response.status === 401) {
      console.warn("[API CLIENT] 🛑 Unauthorized (401). Clearing session and redirecting...");
      clearAuthToken();
      window.location.replace("/login");
    }

    if (response.status === 403) {
      console.warn("[API CLIENT] 🛑 Forbidden (403). Check CORS config or JWT permissions.");
    }

    return response;
  } catch (error: any) {
    clearTimeout(timeoutId);
    if (error.name === "AbortError") {
      throw new Error(`Request Timeout: ${url} aborted after 5s to prevent infinite loading.`);
    }
    console.error(`[API CLIENT] 💥 Fatal Network Error:`, error);
    throw error;
  }
}

export interface GraphQLParams {
  query: string;
  variables?: Record<string, unknown>;
}

export async function fetchGraphQL<T = any>(
  endpoint: string,
  { query, variables }: GraphQLParams
): Promise<T> {
  const response = await authenticatedFetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });

  const result = await response.json();

  if (result.errors) {
    console.error("GraphQL Execution Errors:", result.errors);
    throw new Error(result.errors[0]?.message || "GraphQL query failed");
  }

  return result.data as T;
}