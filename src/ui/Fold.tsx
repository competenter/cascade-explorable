import React, { useState } from "react";

/**
 * Progressive disclosure without new wording: the existing heading is the control. The folded text is only hidden
 * from sight, so screen readers still read it. Do not put links or controls inside.
 */
export function Fold({ label, className = "", children }: { label: React.ReactNode; className?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return <div className={`xp-fold ${className}`} data-open={open}>
    <button type="button" className="xp-fold-btn" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
    <div className={open ? "xp-fold-body" : "xp-sr"}>{children}</div>
  </div>;
}
