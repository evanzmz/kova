"use client";

import type { ReactElement } from "react";
import type { WorkspaceMemberItem } from "@kova/protocol";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const LEGACY_ASSIGNEE_VALUE = "__legacy__";

interface TaskAssigneeSelectProps {
  members: WorkspaceMemberItem[];
  valueUserId?: string;
  fallbackName?: string;
  fallbackInitial?: string;
  disabled?: boolean;
  ariaLabel?: string;
  triggerSize?: "sm" | "default";
  triggerClassName?: string;
  onSelectMember: (member: WorkspaceMemberItem) => void;
}

export function TaskAssigneeSelect({
  members,
  valueUserId,
  fallbackName,
  fallbackInitial,
  disabled = false,
  ariaLabel = "选择真人负责人",
  triggerSize = "default",
  triggerClassName,
  onSelectMember,
}: TaskAssigneeSelectProps): ReactElement {
  const matchedMember =
    (valueUserId ? members.find((m) => m.userId === valueUserId) : undefined) ??
    (fallbackName
      ? members.find(
          (m) =>
            m.name.trim().toLowerCase() === fallbackName.trim().toLowerCase() ||
            m.handle.trim().toLowerCase() === fallbackName.trim().toLowerCase()
        )
      : undefined);

  const selectValue = matchedMember?.userId ?? (fallbackName ? LEGACY_ASSIGNEE_VALUE : "");
  const displayMember = matchedMember ?? members[0];

  const selectItems = [
    ...(!matchedMember && fallbackName
      ? [{ value: LEGACY_ASSIGNEE_VALUE, label: `${fallbackName}（待重派给真人）` }]
      : []),
    ...members.map((m) => ({
      value: m.userId,
      label: m.name,
    })),
  ];

  return (
    <Select
      items={selectItems}
      value={selectValue || (displayMember?.userId ?? "")}
      disabled={disabled || members.length === 0}
      onValueChange={(nextUserId) => {
        if (!nextUserId || nextUserId === LEGACY_ASSIGNEE_VALUE) return;
        const member = members.find((m) => m.userId === nextUserId);
        if (member) {
          onSelectMember(member);
        }
      }}
    >
      <SelectTrigger size={triggerSize} aria-label={ariaLabel} className={cn(triggerClassName)}>
        {matchedMember ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <UserAvatar
              decorative
              name={matchedMember.name}
              avatar={matchedMember.avatar}
              avatarText={matchedMember.avatarText}
              avatarTone={matchedMember.avatarTone}
              className="size-4 shrink-0 text-[9px]"
            />
            <span className="truncate">{matchedMember.name}</span>
          </span>
        ) : fallbackName ? (
          <span className="flex min-w-0 items-center gap-1.5 text-amber-600 dark:text-amber-400">
            <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-[9px] font-medium">
              {fallbackInitial || fallbackName.charAt(0).toUpperCase() || "?"}
            </span>
            <span className="truncate">{fallbackName}</span>
          </span>
        ) : (
          <span className="truncate text-muted-foreground">选择真人负责人</span>
        )}
      </SelectTrigger>
      <SelectPopup className="w-[240px]">
        {!matchedMember && fallbackName && (
          <SelectItem value={LEGACY_ASSIGNEE_VALUE} disabled>
            <span className="truncate text-muted-foreground">
              {fallbackName}（请选择真人重新分派）
            </span>
          </SelectItem>
        )}
        {members.map((member) => (
          <SelectItem key={member.userId} value={member.userId}>
            <span className="flex w-full min-w-0 items-center gap-2">
              <UserAvatar
                decorative
                name={member.name}
                avatar={member.avatar}
                avatarText={member.avatarText}
                avatarTone={member.avatarTone}
                className="size-5 shrink-0 text-[10px]"
              />
              <span className="min-w-0 flex-1 truncate">{member.name}</span>
              <span className="shrink-0 text-[10.5px] text-muted-foreground">@{member.handle}</span>
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
