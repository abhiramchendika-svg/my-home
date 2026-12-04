// Runs once when the Next.js server starts. Fails fast on unsafe configuration.
// The Node-only code lives in instrumentation-node.ts so the edge bundle never pulls it in.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerNode } = await import("./instrumentation-node");
    await registerNode();
  }
}
