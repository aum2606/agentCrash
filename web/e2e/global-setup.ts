import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

const root = path.resolve(import.meta.dirname, "..", "..");

/** Start the stack, publish the throwaway token to the tests, and stop the stack afterwards. */
export default async function globalSetup() {
  if (!existsSync(path.join(root, "web", "dist", "index.html"))) {
    throw new Error("web/dist is missing: run `pnpm build` first (the tests use the production build).");
  }
  const child: ChildProcess = spawn("uv", ["run", "python", "tests/e2e/stack.py", "8799"], {
    cwd: root,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));

  const ready = await new Promise<{ url: string; token: string }>((resolve, reject) => {
    const lines = createInterface({ input: child.stdout! });
    lines.on("line", (line) => {
      try {
        resolve(JSON.parse(line) as { url: string; token: string });
      } catch {
        // uvicorn and the worker log to the same stream; only the JSON line matters
      }
    });
    child.once("exit", (code) => reject(new Error(`the test stack exited early (code ${code})`)));
    setTimeout(() => reject(new Error("the test stack did not become ready in 120 s")), 120_000);
  });
  process.env["E2E_TOKEN"] = ready.token; // inherited by the test workers; never printed

  return async () => {
    child.stdin!.end(); // the stack tears everything down when stdin closes
    const timer = setTimeout(() => child.kill(), 30_000);
    await exited;
    clearTimeout(timer);
  };
}
