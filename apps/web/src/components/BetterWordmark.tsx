import type { SVGProps } from "react";

export function BetterWordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="22 26 56 48" xmlns="http://www.w3.org/2000/svg">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="9.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <polyline points="27.9,31.6 46.1,50 27.9,68.4" />
        <line x1="55.8" y1="68.4" x2="72.8" y2="68.4" />
      </g>
    </svg>
  );
}
