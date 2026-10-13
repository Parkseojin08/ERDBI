import { describe, expect, test } from "vitest";
import { selectOrphans } from "./orphans.ts";

const NOW = new Date("2026-10-13T12:00:00Z");
const HOUR = 3_600_000;

function object(key: string, ageMs: number) {
  return { key, lastModified: new Date(NOW.getTime() - ageMs) };
}

describe("selectOrphans", () => {
  const criteria = { referencedPhotoIds: new Set(["used"]), now: NOW, minAgeMs: 24 * HOUR };

  test("참조가 없고 기준 시간이 지난 객체만 고른다", () => {
    const objects = [
      object("equipment/used", 48 * HOUR),
      object("equipment/orphan-old", 48 * HOUR),
      object("equipment/orphan-new", HOUR),
    ];
    expect(selectOrphans(objects, criteria)).toEqual(["equipment/orphan-old"]);
  });

  test("기준 시간과 같으면 고른다", () => {
    expect(selectOrphans([object("equipment/edge", 24 * HOUR)], criteria)).toEqual([
      "equipment/edge",
    ]);
  });

  test("equipment/ 밖의 키는 건드리지 않는다", () => {
    const objects = [object("r2-check/abc", 48 * HOUR), object("_check/abc", 48 * HOUR)];
    expect(selectOrphans(objects, criteria)).toEqual([]);
  });

  test("참조가 하나도 없으면(db:reset 뒤) 기준 시간이 지난 것은 모두 고른다", () => {
    const objects = [object("equipment/a", 48 * HOUR), object("equipment/b", 25 * HOUR)];
    expect(selectOrphans(objects, { ...criteria, referencedPhotoIds: new Set() })).toEqual([
      "equipment/a",
      "equipment/b",
    ]);
  });
});
