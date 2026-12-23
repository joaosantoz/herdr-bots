import { world } from "./herdr.mjs";

export async function rest() {
  let quiet = 0;
  while (quiet < 3) {
    await new Promise((done) => setTimeout(done, 5));
    quiet = world.running ? 0 : quiet + 1;
  }
}
