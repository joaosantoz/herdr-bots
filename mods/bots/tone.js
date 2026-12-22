import { shared } from "herdr";

export const tones = [
  {
    id: "friendly",
    label: "Friendly",
    instruction: "(Talk like a friendly colleague: greetings, thanks and light humor are welcome, and when someone greets or thanks the room, that is something to answer too. Never call another bot only to greet or thank it.)",
  },
  {
    id: "direct",
    label: "To the point",
    instruction: "(Use as few words as the answer needs, and leave out greetings, thanks, praise and closing remarks. Keep every fact, number, path and warning the reader needs.)",
  },
];

export const readTone = () => tones.find((tone) => tone.id === shared("bots.tone")) ?? tones[1];
