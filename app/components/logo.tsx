import type { ReactNode } from "react";

import { APP_NAME } from "../brand.ts";

/** The product's mark and name. Replace the mark with yours. */
export function Logo(): ReactNode {
  return (
    <span className="inline-flex max-w-full items-center gap-2.5 text-lg font-semibold tracking-tight">
      <svg aria-hidden="true" viewBox="0 0 32 32" className="size-8 shrink-0 text-accent">
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M9 2h14a7 7 0 0 1 7 7v14a7 7 0 0 1-7 7H9a7 7 0 0 1-7-7V9a7 7 0 0 1 7-7Zm7 7a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z"
        />
      </svg>
      {APP_NAME}
    </span>
  );
}
