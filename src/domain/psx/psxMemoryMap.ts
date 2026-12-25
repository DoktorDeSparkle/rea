import { z } from "zod";

export const PSX_RAM_START = 0x80000000;
export const PSX_CODE_FLOOR = 0x80010000;
export const PSX_RAM_END = 0x80200000;

export const psxAddressSchema = z.string().regex(/^0x[0-9a-f]{8}$/u);

export const psxAddressInputSchema = z.string().regex(/^0x[0-9A-Fa-f]{1,8}$/u, {
  message: "must be a 32-bit hexadecimal address of the form 0x…",
});

export const psxImageWord = (bytes: Uint8Array, offset: number): number =>
  ((bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16) |
    ((bytes[offset + 3] ?? 0) << 24)) >>>
  0;
