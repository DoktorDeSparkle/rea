import { describe, expect, it } from "vitest";

import {
  decodeMipsR3000,
  isMipsStackFramePrologue,
  mipsCallTarget,
} from "./mipsR3000.js";

describe("MIPS R3000A decoding", () => {
  it.each([
    [0x00000000, "nop"],
    [0x27bdffe8, "addiu sp,sp,-0x18"],
    [0xafbf0010, "sw ra,0x10(sp)"],
    [0x8fbf0010, "lw ra,0x10(sp)"],
    [0x0c030c92, "jal 0x800c3248"],
    [0x08030c92, "j 0x800c3248"],
    [0x03e00008, "jr ra"],
    [0x0040f809, "jalr ra,v0"],
    [0x00851021, "addu v0,a0,a1"],
    [0x3c03800c, "lui v1,0x800c"],
    [0x34a5ffff, "ori a1,a1,0xffff"],
    [0x00021080, "sll v0,v0,2"],
    [0x10400007, "beq v0,zero,0x800d51d0"],
    [0x1040fffa, "beq v0,zero,0x800d519c"],
    [0x04410003, "bgez v0,0x800d51c0"],
    [0x00a40018, "mult a1,a0"],
    [0x00001812, "mflo v1"],
    [0x0000000c, "syscall 0x0"],
    [0x40026000, "mfc0 v0,12"],
    [0x42000010, "rfe"],
    [0x4a180001, "cop2 0x180001"],
    [0x48880000, "mtc2 t0,0"],
    [0xc8a00000, "lwc2 0,0x0(a1)"],
    [0xa0820003, "sb v0,0x3(a0)"],
    [0xfc000000, ".word 0xfc000000"],
    [0x0000003f, ".word 0x0000003f"],
  ])("decodes %s as %s", (word, text) => {
    expect(decodeMipsR3000(word, 0x800d51b0).text).toBe(text);
  });

  it("resolves call targets in the segment of the delay slot", () => {
    expect(mipsCallTarget(0x0c005400, 0x800c3230)).toBe(0x80015000);
    expect(mipsCallTarget(0x0c005400, 0x000c3230)).toBe(0x00015000);
    expect(mipsCallTarget(0x08005400, 0x800c3230)).toBeNull();
  });

  it.each([
    [0x27bdffe8, true],
    [0x27bdff00, true],
    [0x27bd0018, false],
    [0x27bdffea, false],
    [0x27beffe8, false],
  ])("classifies %s as a stack-frame prologue: %s", (word, expected) => {
    expect(isMipsStackFramePrologue(word)).toBe(expected);
  });
});
