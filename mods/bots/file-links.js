import { exec, home, notify } from "herdr";

const root = String.raw`(?:~|/(?:Users|home|Volumes|Applications|Library|private|tmp|var|etc|opt|usr))/`;
const inText = new RegExp(String.raw`(?<![\w@./~:\\-])${root}[^\s\\<>"'${"`"}*|()\[\]{}$]+`, "g");
const inCode = new RegExp(String.raw`^(${"`"}+) ?(${root}[^\n<>*"'${"`"}|{}$]+?) ?\1$`);
const anyPath = new RegExp(root);
const endOfSentence = /[.,;:!?…]+$/;
const place = /:\d+(?::\d+)?$/;
const isOneFile = (path) => !/\s/.test(path) || (/\.\w{1,8}(?::\d+){0,2}$/.test(path) && !/\s[-~/]/.test(path));

const openScript = String.raw`
for file in "$@"; do [ ! -e "$file" ] || break; done
[ -e "$file" ] || exit 3
file=$(realpath "$file") || exit 4
name=$(printf '%s' "${"${file##*/}"}" | tr '[:upper:]' '[:lower:]')
if [ -d "$file" ]; then
  case "$name" in
    *.*) exec open -R "$file" ;;
    *) exec open "$file" ;;
  esac
fi
[ -f "$file" ] || exit 4
case "$name" in
  *.html | *.htm | *.pdf | *.png | *.jpg | *.jpeg | *.gif | *.webp | *.svg | *.heic | *.bmp | *.tif | *.tiff | *.md | *.txt | *.csv | *.mp4 | *.mov | *.mp3 | *.wav) exec open "$file" ;;
  *.log | *.json | *.jsonl | *.yml | *.yaml | *.toml | *.xml | *.css | *.scss | *.js | *.mjs | *.cjs | *.ts | *.tsx | *.jsx | *.py | *.rb | *.go | *.rs | *.java | *.kt | *.sh | *.pl | *.sql | *.diff | *.patch) exec open -t "$file" ;;
  *) exec open -R "$file" ;;
esac`;

const problems = { 3: "It doesn't exist now", 4: "It isn't a file or a folder that can be opened" };

export const mayHavePaths = (text) => anyPath.test(text);

const addressOf = (path) => `file://${path.replace(/^~/, () => home()).split("/").map((name) => encodeURIComponent(name).replace(/[()]/g, (sign) => (sign === "(" ? "%28" : "%29"))).join("/")}`;

export function pathInCode(code) {
  const path = code.match(inCode)?.[2];
  return path && isOneFile(path) ? addressOf(path) : null;
}

export function pathsInText(text) {
  return [...text.matchAll(inText)].flatMap(({ 0: found, index }) => {
    const path = found.replace(endOfSentence, "");
    const next = text[index + found.length] ?? "";
    const isPattern = "{[<$(".includes(next) ? next !== "" : next === "*" && text[index - 1] !== "*";
    return isPattern ? [] : [{ start: index, end: index + path.length, file: addressOf(path) }];
  });
}

function decoded(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function fileOf(url) {
  const path = url.replace(/^file:\/\/(?:localhost)?(?=\/)/i, "");
  return /^(?:\/(?!\/)|~\/)/.test(path) ? path : null;
}

export async function openFile(path) {
  const written = path.replace(/^~(?=\/)/, () => home());
  const names = [...new Set([decoded(written), written])];
  const result = await exec("/bin/sh", ["-c", openScript, "sh", ...names, ...names.map((name) => name.replace(place, ""))]).catch((error) => ({ code: 1, stderr: error.message }));
  if (result.code) notify({ title: "Couldn't open the file", body: `${names[0]}. ${problems[result.code] ?? result.stderr.trim()}`, level: "error" });
}
