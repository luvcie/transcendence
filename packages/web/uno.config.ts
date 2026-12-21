import presetWind4, { type Theme } from "@unocss/preset-wind4";
import { defineConfig } from "@unocss/vite";

export default defineConfig<Theme>({
  presets: [presetWind4({
    prefix: "u-",
    preflights: { reset: false, theme: "on-demand" },
  })],
  theme: {
    colors: {
      ui: {
        surface: "var(--ui-surface)",
        text: "var(--ui-text)",
        border: "var(--ui-border)",
        divider: "var(--ui-divider)",
        control: "var(--ui-control)",
        "control-border": "var(--ui-control-border)",
        accent: "var(--ui-accent)",
        muted: "var(--ui-muted)",
        danger: "var(--ui-danger)",
      },
    },
  },
  shortcuts: {
    "u-card-face": "u-[grid-area:1/1] [&[inert]]:u-invisible",
    "u-card-title": "u-flex u-justify-between u-gap-[16px] u-text-[20px] u-font-bold",
    "u-card-actions": "u-flex u-flex-wrap u-gap-[8px]",
    "u-field-label": "u-flex u-items-center u-gap-[8px]",
    "u-control-focus": "focus-visible:u-[outline:2px_solid_var(--ui-focus)] focus-visible:u-[outline-offset:3px]",
    "u-control-disabled": "data-[disabled]:u-opacity-50 data-[disabled]:u-cursor-default",
  },
});
