// 컴파일 결과의 ABI를 `src/abi.ts` 소스 문자열로 바꾼다 (gen-abi.ts와 test/ErbdiBadge.ts가 함께 쓴다).
// 출력은 Biome 포맷(2칸 들여쓰기, 큰따옴표, 끝 쉼표, 따옴표 없는 키)과 같아 `npm run format:check`를 통과한다.
import { readFile } from "node:fs/promises";

/** Hardhat 아티팩트 JSON에서 abi 배열을 읽는다. */
export async function readAbiFromArtifact(artifactUrl: URL): Promise<unknown[]> {
  const parsed: unknown = JSON.parse(await readFile(artifactUrl, "utf8"));
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    "abi" in parsed &&
    Array.isArray(parsed.abi)
  ) {
    return parsed.abi;
  }
  throw new Error(`아티팩트에 abi가 없다: ${artifactUrl.pathname}. 먼저 hardhat build를 실행한다.`);
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function render(value: unknown, depth: number): string {
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return JSON.stringify(value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  const pad = "  ".repeat(depth + 1);
  const closePad = "  ".repeat(depth);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const items = value.map((item) => `${pad}${render(item, depth + 1)},`);
    return `[\n${items.join("\n")}\n${closePad}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) return "{}";
    const lines = entries.map(([key, item]) => {
      const name = IDENTIFIER.test(key) ? key : JSON.stringify(key);
      return `${pad}${name}: ${render(item, depth + 1)},`;
    });
    return `{\n${lines.join("\n")}\n${closePad}}`;
  }
  throw new Error(`ABI에 쓸 수 없는 값이다: ${typeof value}`);
}

/** `src/abi.ts`의 전체 내용을 만든다. */
export function renderAbiModule(abi: unknown): string {
  return [
    "// 이 파일은 생성 파일이다. 직접 고치지 않는다.",
    "// 만드는 법: 루트에서 `npm run contract:abi` (hardhat build 뒤 scripts/gen-abi.ts).",
    "// 함수·이벤트·에러를 바꾸면 설계 문서부터 고친다(구현 계획 2절, 개발 2단계 1절).",
    "",
    `export const erbdiBadgeAbi = ${render(abi, 0)} as const;`,
    "",
  ].join("\n");
}
