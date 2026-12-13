import { Link } from "react-router-dom";

import { cn } from "../lib/utils";

export function Logo({
  light = false,
  className,
  to = "/",
  onClick,
}: {
  light?: boolean;
  className?: string;
  to?: string;
  onClick?: () => void;
}) {
  return (
    <Link
      to={to}
      onClick={onClick}
      className={cn("brand-logo inline-flex items-center gap-2.5 no-underline", className)}
      aria-label="MissionFlow AI home"
    >
      <span className="brand-mark inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-[var(--action)]">
        <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true">
          <path d="M7 18.5 13 7l6 11.5M7 18.5h12M13 7v14" stroke="white" strokeWidth="1.5" />
          <circle cx="13" cy="6" r="2.4" fill="currentColor" stroke="white" strokeWidth="1.2" className="text-[var(--action)]" />
          <circle cx="6.3" cy="19" r="2.4" fill="currentColor" stroke="white" strokeWidth="1.2" className="text-[var(--action)]" />
          <circle cx="19.7" cy="19" r="2.4" fill="currentColor" stroke="white" strokeWidth="1.2" className="text-[var(--action)]" />
        </svg>
      </span>
      <span className={cn("brand-wordmark display-font whitespace-nowrap text-[1.08rem] font-bold leading-none tracking-[-.035em]", light ? "text-white" : "text-[var(--midnight)]")}>
        MissionFlow AI
      </span>
    </Link>
  );
}

