import type { ReactElement } from "react";
import { KovaWorkbench } from "@/features/shell/kova-workbench";

export const instant = false;

export default function HomePage(): ReactElement {
  return <KovaWorkbench />;
}
