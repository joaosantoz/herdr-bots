const unseen = "[\\s\\p{C}\\p{Z}\\p{M}\\p{Default_Ignorable_Code_Point}]*";
const pressesKeys = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;
const startsCommand = new RegExp(`^${unseen}[!/！﹗／]`, "u");
const closesAgent = new RegExp(`^${unseen}(?:exit|quit|:q!?|:wq!?)${unseen}$`, "iu");
const allowedCommand = /^\/(?:clear|compact(?: [^]*)?)$/;

// The server refuses the same texts, in problem_in of phone/server.pl.
export function refusalOf({ bot, text }) {
  if (pressesKeys.test(text)) return "It has characters that act as keys in the terminal.";
  if (!bot || allowedCommand.test(text)) return null;
  if (closesAgent.test(text)) return "It would close the agent.";
  return startsCommand.test(text) ? "A message from the phone can't start with ! or /." : null;
}
