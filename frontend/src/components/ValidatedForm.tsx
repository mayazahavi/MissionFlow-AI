import { useId, useLayoutEffect, useState, type ComponentPropsWithoutRef, type FormEvent } from "react";
import { createPortal } from "react-dom";

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Issue = { control: Control; message: string };

function fieldMessage(control: Control) {
  const { validity, value } = control;
  if (validity.customError) return control.validationMessage;
  if (validity.valueMissing || (control.required && control instanceof HTMLInputElement &&
    ["text", "email"].includes(control.type) && !value.trim())) {
    return control.dataset.requiredMessage ?? (control instanceof HTMLSelectElement ? "Choose an option." : "Fill in this field.");
  }
  if (validity.typeMismatch) return "Enter a valid email address.";
  if (validity.badInput) return "Enter a number.";
  if (validity.rangeUnderflow) return `Enter a value of at least ${(control as HTMLInputElement).min}.`;
  if (validity.rangeOverflow) return `Enter a value of at most ${(control as HTMLInputElement).max}.`;
  if (validity.stepMismatch) return "Enter a whole number.";
  if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
    if (value && control.minLength >= 0 && value.trim().length < control.minLength) {
      return `Enter at least ${control.minLength} characters.`;
    }
    if (control.maxLength >= 0 && value.length > control.maxLength) {
      return `Enter no more than ${control.maxLength} characters.`;
    }
  }
  if (validity.patternMismatch) return control.dataset.formatMessage ?? "Check the format of this field.";
  return "";
}

export function ValidatedForm({ onSubmit, validate, children, ...props }: Omit<ComponentPropsWithoutRef<"form">, "onSubmit"> & {
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  validate?: (data: FormData) => Partial<Record<string, string>>;
}) {
  const id = useId();
  const [issues, setIssues] = useState<Issue[]>([]);

  function assess(form: HTMLFormElement) {
    const extra = validate?.(new FormData(form));
    return Array.from(form.elements).flatMap(control => {
      if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) ||
        !control.willValidate) return [];
      const message = fieldMessage(control) || extra?.[control.name];
      return message ? [{ control, message }] : [];
    });
  }

  useLayoutEffect(() => {
    const cleanup = issues.map(({ control }, index) => {
      const previous = control.getAttribute("aria-describedby");
      const description = [previous, `${id}-${index}`].filter(Boolean).join(" ");
      control.setAttribute("aria-invalid", "true");
      control.setAttribute("aria-describedby", description);
      return () => {
        control.removeAttribute("aria-invalid");
        if (previous) control.setAttribute("aria-describedby", previous);
        else control.removeAttribute("aria-describedby");
      };
    });
    return () => cleanup.forEach(reset => reset());
  }, [id, issues]);

  return <form {...props} noValidate onInput={event => {
    props.onInput?.(event);
    if (issues.length) setIssues(assess(event.currentTarget));
  }} onSubmit={event => {
    const found = assess(event.currentTarget);
    setIssues(found);
    if (found.length) {
      event.preventDefault();
      const first = found[0].control;
      for (let section = first.closest("details"); section; section = section.parentElement?.closest("details") ?? null) {
        section.open = true;
      }
      first.focus();
      return;
    }
    onSubmit(event);
  }}>
    {children}
    {issues.map(({ control, message }, index) => {
      const anchor = control.closest("[data-field], label") ?? control.parentElement;
      return anchor?.isConnected && createPortal(
        <span id={`${id}-${index}`} className="field-error" aria-hidden="true">{message}</span>,
        anchor,
        `${id}-${index}`,
      );
    })}
  </form>;
}
