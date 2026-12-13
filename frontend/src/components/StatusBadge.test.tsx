import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StatusBadge } from "./StatusBadge";

describe("StatusBadge", () => {
  it("turns machine status names into readable labels", () => {
    render(<StatusBadge status="NEEDS_CLARIFICATION" />);
    expect(screen.getByText("NEEDS CLARIFICATION")).toBeVisible();
  });

  it("renders an unknown status without failing", () => {
    render(<StatusBadge status="QUEUED_FOR_REVIEW" />);
    expect(screen.getByText("QUEUED FOR REVIEW")).toBeVisible();
  });
});
