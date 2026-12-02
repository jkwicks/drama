// Runs once when the server starts, before it handles any request.
// A configuration problem stops startup with a clear message instead of
// surfacing later as a blank library or failing TMDB calls.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { checkConfigAtStartup } = await import("./instrumentation-node");
    checkConfigAtStartup();
  }
}
