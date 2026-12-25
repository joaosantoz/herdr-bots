const pressesKeys = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;
const startsCommand = /^[\s\p{C}\p{Z}]*[!/！﹗／]/u;
const allowedCommand = /^\/(?:clear|compact(?: [^]*)?)$/;

// The server refuses the same texts, in problem_in of phone/server.pl.
export function refusalOf({ bot, text }) {
  if (pressesKeys.test(text)) return "It has characters that act as keys in the terminal.";
  return bot && startsCommand.test(text) && !allowedCommand.test(text) ? "A message from the phone can't start with ! or /." : null;
}
