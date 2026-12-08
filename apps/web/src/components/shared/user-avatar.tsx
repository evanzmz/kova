"use client";

import type { ReactElement } from "react";
import type { UserAvatarTone } from "@kova/protocol";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { getPixelArtAvatarDataUri, getUserAvatarToneOption, parsePixelArtSeed } from "@/lib/avatar";
import { cn } from "@/lib/utils";

export interface UserAvatarProps {
  name?: string;
  avatar?: string | null;
  avatarText?: string;
  avatarTone?: UserAvatarTone;
  className?: string;
  fallbackClassName?: string;
  imageClassName?: string;
  /** Set true when rendered beside a visible name to avoid redundant screen-reader output. */
  decorative?: boolean;
}

export function UserAvatar({
  name,
  avatar,
  avatarText,
  avatarTone,
  className,
  fallbackClassName,
  imageClassName,
  decorative = false,
}: UserAvatarProps): ReactElement {
  const pixelSeed = parsePixelArtSeed(avatar);
  const toneOption = getUserAvatarToneOption(avatarTone);
  const initials = (avatarText?.trim() || name?.trim().slice(0, 1).toUpperCase() || "U").slice(
    0,
    2
  );
  const src = pixelSeed ? getPixelArtAvatarDataUri(pixelSeed) : null;

  return (
    <Avatar
      aria-hidden={decorative || undefined}
      className={cn(toneOption.backdropClass, className)}
    >
      {src && (
        <AvatarImage
          src={src}
          alt={decorative ? "" : `${name?.trim() || "用户"} 的头像`}
          className={cn("size-full object-cover [image-rendering:pixelated]", imageClassName)}
        />
      )}
      <AvatarFallback className={cn("font-semibold", toneOption.fallbackClass, fallbackClassName)}>
        {initials}
      </AvatarFallback>
    </Avatar>
  );
}
