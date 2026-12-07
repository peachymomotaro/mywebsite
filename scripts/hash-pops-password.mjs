import { readFileSync } from "node:fs";
import { hashPassword } from "../lib/reading-river/auth.ts";

const password = readFileSync(0, "utf8");
if (!password) {
  console.error("Enter a non-empty password.");
  process.exitCode = 1;
} else {
  process.stdout.write(`${await hashPassword(password)}\n`);
}
