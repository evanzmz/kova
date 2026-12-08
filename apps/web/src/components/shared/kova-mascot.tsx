"use client";

import { type ReactElement, useId } from "react";
import { cn } from "@/lib/utils";

export interface KovaMascotSvgProps {
  className?: string;
  withBackground?: boolean;
  decorative?: boolean;
  label?: string;
}

/**
 * Hand-crafted vector SVG of the Kova mascot (violet cat-eared companion with
 * deep indigo visor, cyan happy eyes, white smile, and four-point sparkle).
 */
export function KovaMascotSvg({
  className,
  withBackground = true,
  decorative = true,
  label = "Kova",
}: KovaMascotSvgProps): ReactElement {
  const clipId = useId();

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      fill="none"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
      className={cn("size-full", className)}
    >
      <defs>
        <clipPath id={clipId}>
          <path d="M31 103C34 94 41 88 50 86H78C87 88 94 94 97 103C88 111 76 115 64 115C52 115 40 111 31 103Z" />
        </clipPath>
      </defs>

      {withBackground && <rect width="128" height="128" fill="#E0D7FE" />}

      {/* Shoulders & Bust */}
      <g clipPath={`url(#${clipId})`}>
        <path
          d="M31 103C34 94 41 88 50 86H78C87 88 94 94 97 103C88 111 76 115 64 115C52 115 40 111 31 103Z"
          fill="#855CF8"
        />
        <ellipse cx="64" cy="91" rx="23" ry="12" fill="#1B1742" />
        <ellipse cx="64" cy="116" rx="15" ry="9.5" fill="#C6B3FC" />
      </g>
      <path
        d="M31.5 102.5C34.5 94 41 88.5 49 86.5"
        stroke="#1B1742"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
      <path
        d="M96.5 102.5C93.5 94 87 88.5 79 86.5"
        stroke="#1B1742"
        strokeWidth="4.5"
        strokeLinecap="round"
      />

      {/* Cat-Eared Helmet Hood */}
      <path
        d="M64 29C58 29 53 30 49 32C42 23 35 17 30 19C24 21 22 36 24 52C19 64 21 79 31 89C40 97 52 100 64 100C76 100 88 97 97 89C107 79 109 64 104 52C106 36 104 21 98 19C93 17 86 23 79 32C75 30 70 29 64 29Z"
        fill="#855CF8"
        stroke="#1B1742"
        strokeWidth="4.5"
        strokeLinejoin="round"
      />
      <path d="M31 46C30 36 32 27 35 26C38 25 43 29 46 34C39 37 34 41 31 46Z" fill="#6C4CD6" />
      <path d="M97 46C98 36 96 27 93 26C90 25 85 29 82 34C89 37 94 41 97 46Z" fill="#6C4CD6" />

      {/* Visor */}
      <path
        d="M64 38C87 38 99 50 99 66C99 83 85 93 64 93C43 93 29 83 29 66C29 50 41 38 64 38Z"
        fill="#1B1742"
      />

      {/* Happy Glowing Eyes & Smile */}
      <path
        d="M41 68C41 61 45 57.5 49.5 58C53.5 58.5 56 62 55.5 67.5C55.3 69 54 69.8 52.5 69.2C49.5 68 46 68 43.5 69C42 69.5 41 69 41 68Z"
        fill="#9BE7FC"
      />
      <path
        d="M87 68C87 61 83 57.5 78.5 58C74.5 58.5 72 62 72.5 67.5C72.7 69 74 69.8 75.5 69.2C78.5 68 82 68 84.5 69C86 69.5 87 69 87 68Z"
        fill="#9BE7FC"
      />
      <path
        d="M57.5 74.5C60 79.5 68 79.5 70.5 74.5"
        stroke="#FFFFFF"
        strokeWidth="3.8"
        strokeLinecap="round"
      />

      {/* Four-Point Sparkle */}
      <path
        d="M40 33.5Q41.4 43.2 50.5 45Q41.4 46.8 40 56.5Q38.6 46.8 29.5 45Q38.6 43.2 40 33.5Z"
        fill="#9BE7FC"
      />
    </svg>
  );
}

export interface KovaAvatarProps {
  className?: string;
  decorative?: boolean;
  label?: string;
}

/**
 * Circular avatar container displaying the Kova mascot SVG.
 */
export function KovaAvatar({
  className,
  decorative = true,
  label = "Kova",
}: KovaAvatarProps): ReactElement {
  return (
    <span
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#E0D7FE] select-none",
        className
      )}
    >
      <KovaMascotSvg decorative withBackground={false} />
    </span>
  );
}

export function isKovaAgentIdentity(candidate?: {
  id?: string | null;
  handle?: string | null;
  name?: string | null;
  agentSource?: string | null;
}): boolean {
  if (!candidate) return false;
  if (candidate.agentSource === "default") return true;
  if (candidate.id === "member-agent-kova") return true;
  const handle = candidate.handle?.trim().toLowerCase();
  if (handle === "kova") return true;
  const name = candidate.name?.trim().toLowerCase();
  if (name === "kova") return true;
  return false;
}
