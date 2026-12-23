import { world } from "./herdr.mjs";

export async function rest() {
  const limit = performance.now() + 30000;
  let quiet = 0;
  while (quiet < 3) {
    await new Promise((done) => setTimeout(done, 5));
    quiet = world.running ? 0 : quiet + 1;
    if (performance.now() > limit) throw new Error(`${world.running} programs or readings of folders of the test didn't end in 30 seconds.`);
  }
}
