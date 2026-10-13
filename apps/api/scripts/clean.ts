// 빌드 전에 이전 출력(dist)을 지운다. 지워진 소스의 JS가 남지 않게 한다.
import { rmSync } from "node:fs";
import { join } from "node:path";

rmSync(join(import.meta.dirname, "..", "dist"), { recursive: true, force: true });
