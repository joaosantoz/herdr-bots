import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { actionButton } from "./board.js";
import { theme } from "./drawing.js";
import { unknownBots } from "./known-folders.js";
import { answerNew, answerSame } from "./returning-bots.js";
import { showView } from "./views.js";

const sameAction = (names, label) => ({ id: `same-${names[0]}`, label, main: true, press: () => answerSame(names) });

export const answersFor = (name) => [sameAction([name], "Same bot"), { id: `new-${name}`, label: "New bot", confirms: `new-${name}`, asks: "Press again to start clean", press: () => answerNew(name) }];

export const whatHappens = "Same bot keeps everything. New bot starts clean. Until you answer, nothing starts or is sent.";

function question(id, title, text, actions) {
  const colors = theme();
  return v_flex()
    .id(id)
    .flex_none()
    .p(12)
    .gap(8)
    .rounded(10)
    .bg(colors.raised)
    .child(div().text_size(13).text_color(colors.foreground).child(title))
    .child(div().text_size(12).text_color(colors.muted).child(text))
    .child(h_flex().flex_wrap().gap(6).children(actions.map(actionButton)));
}

export const askInChat = (name) => question(`returned-${name}`, `A folder named ${name} appeared again. Is it the same bot?`, whatHappens, answersFor(name));

const askAll = (names) => question("returned-all", `The folders of ${names.length} bots appeared again. Are they the same bots?`, whatHappens, [
  sameAction(names, `Same bot for all ${names.length}`),
  { id: "one-by-one", label: "Answer one by one", press: () => showView("inbox") },
]);

export function askInList() {
  const names = Object.keys(unknownBots());
  if (!names.length) return [];
  return [names.length === 1 ? askInChat(names[0]) : askAll(names)];
}
