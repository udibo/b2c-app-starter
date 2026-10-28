import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom parses its default stylesheet on the first getComputedStyle; pay it here, not in the first *ByRole query.
getComputedStyle(document.documentElement);

afterEach(() => {
  cleanup();
});
