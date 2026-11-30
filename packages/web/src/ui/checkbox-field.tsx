import { Checkbox } from "@kobalte/core/checkbox";
import type { JSX } from "@solidjs/web";

interface CheckboxFieldProps {
  id: string;
  preference: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: JSX.Element;
}

// keep the browser's checkbox visible
const nativeInputStyle: JSX.CSSProperties = {
  border: "revert",
  clip: "auto",
  "clip-path": "none",
  height: "auto",
  margin: "revert",
  overflow: "visible",
  padding: "revert",
  position: "static",
  width: "auto",
  "white-space": "normal",
};

export function CheckboxField(props: CheckboxFieldProps) {
  return <Checkbox class="u-justify-self-start" checked={props.checked} onChange={props.onChange}>
    <Checkbox.Label class="u-field-label">
      <Checkbox.Input id={props.id} data-preference={props.preference} style={nativeInputStyle}
        class="u-control-focus u-accent-ui-accent" />
      {props.children}
    </Checkbox.Label>
  </Checkbox>;
}
