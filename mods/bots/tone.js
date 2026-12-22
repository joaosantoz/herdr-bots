import { shared } from "herdr";

export const tones = [
  {
    id: "friendly",
    label: "Friendly",
    instruction: "(Talk like a friendly colleague: greetings, thanks and light humor are welcome, and a greeting deserves a greeting. Never call another bot only to greet or thank it.)",
  },
  {
    id: "direct",
    label: "To the point",
    instruction: "(Use as few words as the answer needs, and leave out greetings, thanks, praise and closing remarks. Keep every fact, number, path and warning the reader needs. A question to you always gets an answer, never PASS.)",
  },
];

export const readTone = () => tones.find((tone) => tone.id === shared("bots.tone")) ?? tones[1];
