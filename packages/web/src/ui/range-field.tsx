interface RangeFieldProps {
  class?: string;
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  valueText: string;
  onChange: (value: number) => void;
}

export function RangeField(props: RangeFieldProps) {
  return <div class={["u-border-t u-border-t-solid u-border-t-ui-divider u-py-[14px]", props.class]}>
    <label for={props.id} class="u-block u-mb-[6px]">{props.label}</label>
    <div class="u-flex u-items-center u-gap-[12px]">
      <input id={props.id} type="range" class="u-control-focus u-accent-ui-accent"
        min={props.min} max={props.max} step={props.step} value={props.value} aria-valuetext={props.valueText}
        onInput={event => props.onChange(event.currentTarget.valueAsNumber)} />
      <output id={`${props.id}-value`} for={props.id} class="u-text-ui-accent" aria-hidden="true">{props.valueText}</output>
    </div>
  </div>;
}
