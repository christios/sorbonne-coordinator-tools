import { useState, type ReactNode } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { PlanChanges } from "@/components/PlanChanges";
import type { PlanTouch } from "@/services/planImpact";

type Asking = {
  touches: PlanTouch[];
  title: string;
  confirmLabel: string;
  act: () => void;
  onCancel?: () => void;
};

/**
 * Ask before a change that reaches placed classes of the Semester plan; go straight on when it
 * reaches none. `check` takes what the change reaches, how to ask, and the change itself;
 * `dialog` goes anywhere in the page that asks.
 */
export function usePlanCheck(): {
  check: (touches: PlanTouch[], ask: { title: string; confirmLabel: string; onCancel?: () => void }, act: () => void) => void;
  dialog: ReactNode;
} {
  const [asking, setAsking] = useState<Asking | null>(null);
  const check = (touches: PlanTouch[], ask: { title: string; confirmLabel: string; onCancel?: () => void }, act: () => void) => {
    if (!touches.length) {
      act();
      return;
    }
    setAsking({ touches, ...ask, act });
  };
  const dialog = (
    <ConfirmDialog
      open={asking !== null}
      wide
      title={asking?.title ?? ""}
      description={
        asking
          ? `${asking.touches.length === 1 ? "A class" : `${asking.touches.length} classes`} already placed on the Semester plan ${asking.touches.length === 1 ? "changes" : "change"} with it.`
          : ""
      }
      confirmLabel={asking?.confirmLabel ?? ""}
      cancelLabel="Don't change it"
      tone={asking?.touches.some((touch) => touch.effect === "stranded") ? "danger" : "primary"}
      onConfirm={() => {
        const act = asking?.act;
        setAsking(null);
        act?.();
      }}
      onClose={() => {
        asking?.onCancel?.();
        setAsking(null);
      }}
    >
      {asking ? <PlanChanges touches={asking.touches} /> : null}
    </ConfirmDialog>
  );
  return { check, dialog };
}
