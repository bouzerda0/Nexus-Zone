import test from "node:test";
import assert from "node:assert/strict";
import {
  isAbortError,
  resolveProjectDetailViewState,
  resolveProjectsListViewState,
} from "./projects-view-state.js";

test("isAbortError detects DOMException and plain Error aborts", () => {
  assert.equal(isAbortError(new DOMException("Aborted", "AbortError")), true);
  assert.equal(isAbortError({ name: "AbortError" }), true);
  assert.equal(isAbortError(new Error("Network failed")), false);
  assert.equal(isAbortError(null), false);
});

test("resolveProjectsListViewState prevents No projects flash until settled", () => {
  // Initial mount before first response settles
  assert.equal(
    resolveProjectsListViewState({
      hasLoadedOnce: false,
      isLoading: false,
      isRefreshing: false,
      hasValidData: false,
      error: null,
      itemCount: 0,
    }),
    "loading"
  );

  // Loading or retrying without valid data stays in loading
  assert.equal(
    resolveProjectsListViewState({
      hasLoadedOnce: true,
      isLoading: false,
      isRefreshing: true,
      hasValidData: false,
      error: "Previous failure",
      itemCount: 0,
    }),
    "loading"
  );

  // Settled error
  assert.equal(
    resolveProjectsListViewState({
      hasLoadedOnce: true,
      isLoading: false,
      isRefreshing: false,
      hasValidData: false,
      error: "HTTP 500",
      itemCount: 0,
    }),
    "error"
  );

  // Settled empty success
  assert.equal(
    resolveProjectsListViewState({
      hasLoadedOnce: true,
      isLoading: false,
      isRefreshing: false,
      hasValidData: true,
      error: null,
      itemCount: 0,
    }),
    "empty"
  );

  // Settled with items (keeps ready during background manual refresh)
  assert.equal(
    resolveProjectsListViewState({
      hasLoadedOnce: true,
      isLoading: false,
      isRefreshing: true,
      hasValidData: true,
      error: null,
      itemCount: 5,
    }),
    "ready"
  );
});

test("resolveProjectDetailViewState blocks stale error flash when switching projects", () => {
  // Switching from errored project-a to project-b stays loading on frame 1
  assert.equal(
    resolveProjectDetailViewState({
      cleanSlug: "project-b",
      loadedSlug: "project-a",
      isLoading: false,
      isRefreshing: false,
      hasData: false,
      error: "Project A not found",
    }),
    "loading"
  );

  // Retrying current failed project stays loading while in flight
  assert.equal(
    resolveProjectDetailViewState({
      cleanSlug: "project-a",
      loadedSlug: "project-a",
      isLoading: false,
      isRefreshing: true,
      hasData: false,
      error: "HTTP 500",
    }),
    "loading"
  );

  // Missing slug resolves directly to error
  assert.equal(
    resolveProjectDetailViewState({
      cleanSlug: "",
      loadedSlug: "",
      isLoading: false,
      isRefreshing: false,
      hasData: false,
      error: null,
    }),
    "error"
  );

  // Settled genuine failure for active slug
  assert.equal(
    resolveProjectDetailViewState({
      cleanSlug: "missing-slug",
      loadedSlug: "missing-slug",
      isLoading: false,
      isRefreshing: false,
      hasData: false,
      error: "Project not found.",
    }),
    "error"
  );

  // Ready when settled for active slug with data
  assert.equal(
    resolveProjectDetailViewState({
      cleanSlug: "real-time-forum",
      loadedSlug: "real-time-forum",
      isLoading: false,
      isRefreshing: false,
      hasData: true,
      error: null,
    }),
    "ready"
  );
});
