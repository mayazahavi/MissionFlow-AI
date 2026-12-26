import { CircleHelp, Lightbulb } from "lucide-react";
import { createContext, useContext, useState } from "react";
import { createPortal } from "react-dom";

import { Dialog } from "../../components/ui/Dialog";
import "./guide.css";

export type Guide = {
  title: string;
  intro: string;
  steps: readonly (readonly [string, string])[];
  example?: string;
};

export function GuideButton({ guide }: { guide: Guide }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="guide-trigger" aria-label="Help" aria-haspopup="dialog"
      aria-description={guide.title} aria-expanded={open} onClick={() => setOpen(true)}>
      <CircleHelp size={17} aria-hidden /><span>Help</span>
    </button>
    <Dialog open={open} onOpenChange={setOpen} title={guide.title} description={guide.intro} className="page-guide">
      <ol className="guide-steps">
        {guide.steps.map(([heading, text], index) => <li key={heading}>
          <span className="guide-number" aria-hidden>{index + 1}</span>
          <div><h3>{heading}</h3><p>{text}</p></div>
        </li>)}
      </ol>
      {guide.example && <div className="guide-example">
        <Lightbulb size={18} aria-hidden />
        <div><strong>Example</strong><p>{guide.example}</p></div>
      </div>}
      <button className="guide-dismiss" type="button" onClick={() => setOpen(false)}>Got it</button>
    </Dialog>
  </>;
}

// The page owns the instructions, while the trigger stays in the sticky workspace header.
export const GuideSlot = createContext<HTMLElement | null>(null);

export function PageGuide({ guide }: { guide: Guide }) {
  const slot = useContext(GuideSlot);
  return slot ? createPortal(<GuideButton guide={guide} />, slot) : null;
}
