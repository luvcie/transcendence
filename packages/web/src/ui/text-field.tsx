import { createUniqueId, Show } from "solid-js";

interface TextFieldProps {
  name: string;
  label: string;
  type: "email" | "text" | "password" | "url";
  autocomplete: string;
  value: string;
  onChange: (value: string) => void;
  description?: string;
  // Shown under the field; the input is then marked invalid and described by it.
  error?: string;
  ref?: (input: HTMLInputElement) => void;
}

// A native input. Kobalte's alpha TextField reads its value and validation state outside a tracking scope
// (docs/ARCHITECTURE.md), so the label, hint and error are tied to the input here: for, aria-describedby,
// aria-invalid.
export function TextField(props: TextFieldProps) {
  const id = createUniqueId();
  // An error states the field's rule itself, so it takes the hint's place.
  const hint = () => props.error ? undefined : props.description;
  const describedBy = () => props.error ? `${id}-error` : hint() ? `${id}-description` : undefined;
  return <div class="u-grid u-gap-[4px]">
    <label for={id} class="u-font-bold">{props.label}</label>
    <input id={id} ref={props.ref} name={props.name} type={props.type} autocomplete={props.autocomplete} spellcheck={false}
      value={props.value} onInput={event => props.onChange(event.currentTarget.value)}
      aria-invalid={props.error ? "true" : undefined} aria-describedby={describedBy()}
      class="u-control-focus u-px-[10px] u-py-[8px] u-bg-ui-control u-text-ui-text
        u-border u-border-solid u-border-ui-control-border [&[aria-invalid]]:u-border-ui-danger" />
    <Show when={hint()}>
      <p id={`${id}-description`} class="u-m-0 u-text-ui-muted u-text-[13px]">{hint()}</p>
    </Show>
    {/* role=alert: a screen reader reads the message out as soon as it appears. */}
    <Show when={props.error}>
      <p id={`${id}-error`} role="alert" class="u-m-0 u-text-ui-danger u-text-[13px]">{props.error}</p>
    </Show>
  </div>;
}
