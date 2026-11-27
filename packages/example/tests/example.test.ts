import assert from "node:assert/strict";

import { greet } from "../index.ts";

assert.equal(greet("Ponytail"), "Hello, Ponytail!");
