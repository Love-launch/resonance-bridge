/** 内容校验 CLI：`pnpm --filter @rb/content validate`（CI 的 schema:content 用它）。 */

import { loadAllContent } from "./index.js";

const results = loadAllContent();
let failed = 0;

for (const { id, result } of results) {
  if (result.ok) {
    console.log(`OK   ${id}  v${result.value.document.contentVersion}`);
  } else {
    failed += 1;
    console.error(`FAIL ${id}`);
    for (const error of result.errors) console.error(`     - ${error}`);
  }
}

if (results.length === 0) {
  console.error("没有找到任何内容文件");
  process.exit(1);
}

process.exit(failed === 0 ? 0 : 1);
