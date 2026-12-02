import { Switch } from "@kobalte/core/switch";

interface SwitchFieldProps {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function SwitchField(props: SwitchFieldProps) {
  return <Switch checked={props.checked} onChange={props.onChange}>
    <div class="u-field-label">
      <Switch.Input id={props.id} class="ui-switch-input" />
      <Switch.Control aria-hidden="true"
        class="ui-switch-control u-inline-flex u-items-center u-w-[30px] u-h-[16px] u-p-[2px]
          u-rounded-[999px] u-cursor-pointer data-[checked]:u-justify-end">
        <Switch.Thumb class="ui-switch-thumb u-size-[10px] u-rounded-[50%]" />
      </Switch.Control>
      <Switch.Label class="ui-switch-label u-cursor-pointer">{props.label}</Switch.Label>
    </div>
    {props.description && <Switch.Description as="p" class="hint">{props.description}</Switch.Description>}
  </Switch>;
}
