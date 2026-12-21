import { MAX_PITCH } from "./constants";

/**
 * Every simulated value is snapped to a power-of-two grid after each tick, on
 * both server and client. The wire format carries exactly those values, so a
 * client that replays its pending inputs from an acknowledged snapshot starts
 * from the server's state bit for bit, and only true divergence causes a
 * correction.
 */
export const POS_SCALE = 512;
export const VEL_SCALE = 256;
const TAU = Math.PI * 2;
const ANGLE_STEPS = 65536;
const PITCH_SCALE = 10000;
/** View ticks (fractional server ticks) travel as integers in 1/100 tick. */
export const VIEW_TICK_SCALE = 100;

export const quantPos = (v: number) => Math.round(v * POS_SCALE);
export const dequantPos = (q: number) => q / POS_SCALE;
export const snapPos = (v: number) => Math.round(v * POS_SCALE) / POS_SCALE;

export const quantVel = (v: number) => Math.round(v * VEL_SCALE);
export const dequantVel = (q: number) => q / VEL_SCALE;
export const snapVel = (v: number) => Math.round(v * VEL_SCALE) / VEL_SCALE;

/** Yaw in radians → 16-bit unsigned turn fraction. */
export function quantYaw(yaw: number): number {
  const turns = ((yaw % TAU) + TAU) % TAU / TAU;
  return Math.round(turns * ANGLE_STEPS) % ANGLE_STEPS;
}
export const dequantYaw = (q: number) => (q / ANGLE_STEPS) * TAU;

export function quantPitch(pitch: number): number {
  return Math.round(Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch)) * PITCH_SCALE);
}
export const dequantPitch = (q: number) => q / PITCH_SCALE;
