import type { ReactNode } from "react";

export function Illustration(): ReactNode {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 288"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-52 max-w-full text-accent md:w-2/5"
    >
      <defs>
        <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r="1.5" fill="currentColor" opacity=".24" />
        </pattern>
      </defs>
      <ellipse cx="180" cy="144" rx="178" ry="139" fill="url(#dots)" />
      <g transform="rotate(9 187 144)">
        <rect x="101" y="46" width="183" height="199" rx="14" fill="currentColor" opacity=".22" />
      </g>
      <g transform="rotate(-7 170 144)">
        <rect
          x="77"
          y="39"
          width="183"
          height="208"
          rx="14"
          fill="var(--surface)"
          stroke="currentColor"
          strokeWidth="3"
        />
        <path d="M111 90h65" stroke="currentColor" strokeWidth="10" />
        <path
          d="M111 123h115m-115 23h94m-94 23h53"
          stroke="currentColor"
          strokeWidth="6"
          opacity=".35"
        />
        <path d="M111 209c15-34 7 14 20-3s2 8 27-3" stroke="currentColor" strokeWidth="3" />
      </g>
      <g transform="rotate(37 251 152)">
        <path
          d="M237 89q0-10 10-10h8q10 0 10 10v112l-14 28-14-28Z"
          fill="var(--surface)"
          stroke="currentColor"
          strokeWidth="3"
        />
        <path d="M237 104h28v96h-28zm7 112h14l-7 13z" fill="currentColor" />
        <path d="M246 110v84" stroke="var(--accent-ink)" opacity=".6" strokeWidth="3" />
      </g>
    </svg>
  );
}
