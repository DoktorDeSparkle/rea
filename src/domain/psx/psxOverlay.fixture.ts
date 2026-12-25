export const psxWordBytes = (value: number): number[] => [
  value & 0xff,
  (value >>> 8) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 24) & 0xff,
];

const PSX_FIXTURE_BASE = 0x800c3208;
export const PSX_FIXTURE_SUM = 0x800c3248;
export const PSX_FIXTURE_FIRST_CONSTRUCTOR = 0x800c3220;
export const PSX_FIXTURE_SECOND_CONSTRUCTOR = 0x800c3250;
const PSX_FIXTURE_STORE = 0x800c3278;
export const PSX_FIXTURE_HELPERS = 0x800c3288;
export const PSX_FIXTURE_HELPER_COUNT = 4;
export const PSX_FIXTURE_MAIN_CALL = 0x80015000;

export const mips = {
  jal: (target: number): number =>
    (0x0c000000 | ((target >>> 2) & 0x3ffffff)) >>> 0,
  frame: (bytes: number): number => (0x27bd0000 | (-bytes & 0xffff)) >>> 0,
  unframe: (bytes: number): number => (0x27bd0000 | bytes) >>> 0,
  saveRa: 0xafbf0010,
  restoreRa: 0x8fbf0010,
  jrRa: 0x03e00008,
  nop: 0,
};

const chara = (id: number, constructor: number): number[] => [
  ...psxWordBytes(id),
  ...psxWordBytes(constructor),
];

const HELPER_WORDS = 8;
const helperBytes = (index: number): number => (HELPER_WORDS + 2 * index) * 4;
export const psxFixtureHelper = (index: number): number =>
  PSX_FIXTURE_HELPERS +
  Array.from({ length: index }, (_, earlier) => helperBytes(earlier)).reduce(
    (total, bytes) => total + bytes,
    0,
  );
export const PSX_FIXTURE_DRIVER = psxFixtureHelper(PSX_FIXTURE_HELPER_COUNT);

const helper = (index: number): number[] =>
  [
    mips.frame(24),
    mips.saveRa,
    mips.jal(
      index + 1 < PSX_FIXTURE_HELPER_COUNT
        ? psxFixtureHelper(index + 1)
        : PSX_FIXTURE_SUM,
    ),
    mips.nop,
    ...Array.from({ length: 2 * index }, () => mips.nop),
    mips.restoreRa,
    mips.nop,
    mips.jrRa,
    mips.unframe(24),
  ].flatMap(psxWordBytes);

export const psxOverlayFixture = (): Uint8Array =>
  Uint8Array.from([
    ...chara(0x1234, PSX_FIXTURE_FIRST_CONSTRUCTOR),
    ...chara(0x5678, PSX_FIXTURE_SECOND_CONSTRUCTOR),
    ...chara(0, 0),
    ...[
      mips.frame(24),
      mips.saveRa,
      mips.jal(PSX_FIXTURE_SUM),
      0x24840001,
      mips.jal(PSX_FIXTURE_MAIN_CALL),
      mips.nop,
      mips.restoreRa,
      mips.nop,
      mips.jrRa,
      mips.unframe(24),
    ].flatMap(psxWordBytes),
    ...[mips.jrRa, 0x00851021].flatMap(psxWordBytes),
    ...[
      mips.frame(24),
      mips.saveRa,
      mips.jal(PSX_FIXTURE_SUM),
      0x00002821,
      0x3c03800c,
      0x24633278,
      mips.restoreRa,
      0xac620000,
      mips.jrRa,
      mips.unframe(24),
    ].flatMap(psxWordBytes),
    ...psxWordBytes(0),
    ...psxWordBytes(0),
    ...Buffer.from("s00a\0\0\0\0", "latin1"),
    ...Array.from({ length: PSX_FIXTURE_HELPER_COUNT }, (_, index) =>
      helper(index),
    ).flat(),
    ...[
      mips.frame(24),
      mips.saveRa,
      mips.jal(psxFixtureHelper(0)),
      mips.nop,
      mips.jal(psxFixtureHelper(1)),
      mips.nop,
      mips.jal(psxFixtureHelper(2)),
      mips.nop,
      mips.jal(psxFixtureHelper(3)),
      mips.nop,
      mips.restoreRa,
      mips.nop,
      mips.jrRa,
      mips.unframe(24),
    ].flatMap(psxWordBytes),
  ]);
