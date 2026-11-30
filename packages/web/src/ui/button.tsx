import { Button as ButtonPrimitive } from "@kobalte/core/button";
import { omit } from "solid-js";

type ButtonProps = Omit<Parameters<typeof ButtonPrimitive<"button">>[0], "as" | "class"> & {
  appearance?: "default" | "primary" | "card" | "quiet";
  class?: string;
};

export function Button(props: ButtonProps) {
  const buttonProps = omit(props, "appearance", "class");
  return <ButtonPrimitive type="button" {...buttonProps}
    data-appearance={props.appearance ?? "default"}
    class={["ui-button u-control-focus u-control-disabled", props.class]} />;
}
