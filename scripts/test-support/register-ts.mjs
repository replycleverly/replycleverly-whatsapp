// Lets `node --experimental-strip-types` run tests whose source files import each other without a ".ts"
// ending (as the Next.js app code does). Usage: node --experimental-strip-types --import ./scripts/test-support/register-ts.mjs x.test.ts
import { register } from "node:module";

register("./ts-resolve-hook.mjs", import.meta.url);
