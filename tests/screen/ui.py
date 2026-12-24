"""Runs one scenario inside the container. Each line is a command and its arguments."""
import csv, io, json, os, shlex, shutil, subprocess, sys, time, uuid
from bisect import bisect
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from PIL import Image, ImageOps, ImageStat

HOME = Path("/home/qa")
APP = HOME / ".config/herdr-app"
ICONS = {"chat": (23, 873), "team": (58, 873), "board": (93, 873), "settings": (128, 873), "inbox": (1196, 25), "board-inbox": (1231, 25)}
GAP = 40
WAIT = 15


class Doubt(Exception):
    pass


def run(*args, **options):
    return subprocess.run(args, check=True, capture_output=True, text=True, **options).stdout


def xdo(*args):
    return run("xdotool", *map(str, args))


def plain(text):
    return " ".join("".join(c for c in word.casefold() if c.isalnum() or c in ":-") for word in text.split()).strip()


def tesseract(image, mode, name):
    path = f"/tmp/{name}.png"
    image.save(path)
    out = run("tesseract", path, "-", "-l", "eng+por", "--psm", str(mode), "tsv", env={**os.environ, "OMP_THREAD_LIMIT": "1"})
    return [row for row in csv.DictReader(io.StringIO(out), delimiter="\t", quoting=csv.QUOTE_NONE) if (row["text"] or "").strip()]


def lines_at(image, scale):
    lines = {}
    for row in tesseract(image.resize((image.width * scale, image.height * scale), Image.LANCZOS), 11, f"screen-{scale}"):
        left, top, width, height = (int(row[key]) / scale for key in ("left", "top", "width", "height"))
        lines.setdefault((row["block_num"], row["par_num"], row["line_num"]), []).append((plain(row["text"]), left, top, width, height))
    return list(lines.values())


def once(points):
    kept = []
    for x, y in points:
        if not any(abs(x - a) <= 10 and abs(y - b) <= 10 for a, b in kept):
            kept.append((x, y))
    return kept


def places(lines, text):
    wanted = plain(text).split()
    found = []
    for line in lines:
        for start in range(len(line) - len(wanted) + 1):
            part = line[start:start + len(wanted)]
            if [word[0] for word in part] == wanted:
                found.append((round((part[0][1] + part[-1][1] + part[-1][3]) / 2), round(sum(word[2] + word[4] / 2 for word in part) / len(part))))
    return once(found)


class Screen:
    def __init__(self):
        run("herdr-app", "shot", "/tmp/first.png")
        time.sleep(0.2)
        run("herdr-app", "shot", "/tmp/screen.png")
        self.image = Image.open("/tmp/screen.png").convert("L")

    def lines(self):
        with ThreadPoolExecutor(2) as pool:
            first, second = pool.map(lambda scale: lines_at(self.image, scale), (1, 2))
        return first + second

    def buttons(self):
        boxes = [box for box in button_boxes() if box[2] > box[3] + 8]
        if not boxes:
            return []
        cuts = [cut(self.image, box) for box in boxes]
        sheet = Image.new("L", (max(part.width for part in cuts) + 2 * GAP, sum(part.height + GAP for part in cuts)), 255)
        ends = []
        for part in cuts:
            top = ends[-1] if ends else 0
            sheet.paste(part, (GAP, top + GAP // 2))
            ends.append(top + part.height + GAP)
        names = [[] for _ in boxes]
        for row in tesseract(sheet, 6, "buttons"):
            word = row["text"].strip("|[](){} ")
            if word:
                names[min(bisect(ends, int(row["top"]) + int(row["height"]) // 2), len(boxes) - 1)].append(word)
        return [(plain(" ".join(words)), (box[0] + box[2] // 2, box[1] + box[3] // 2), box) for words, box in zip(names, boxes)]


def cut(image, box):
    x, y, width, height = box
    inside = image.crop((x + 3, y + 3, x + width - 3, y + height - 3))
    if ImageStat.Stat(inside).mean[0] < 128:
        inside = ImageOps.invert(inside)
    return inside.resize((inside.width * 3, inside.height * 3), Image.LANCZOS)


def button_boxes():
    from gi.repository import GLib

    for _ in range(10):
        try:
            return read_button_boxes()
        except GLib.GError:
            time.sleep(0.2)
    raise Doubt("the accessibility tree kept changing while it was read")


def read_button_boxes():
    import pyatspi

    def nodes(node):
        yield node
        for index in range(node.childCount):
            child = node.getChildAtIndex(index)
            if child is not None:
                yield from nodes(child)

    desktop = pyatspi.Registry.getDesktop(0)
    found = []
    for index in range(desktop.childCount):
        for node in nodes(desktop.getChildAtIndex(index)):
            if node.getRoleName() == "button":
                box = node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
                if box.y >= 0 and box.height > 20:
                    found.append((box.x, box.y, box.width, box.height))
    return found


def window():
    return next(line.split()[0] for line in run("xwininfo", "-root", "-tree").splitlines() if "herdr" in line.lower() and '"' in line)


def move(x, y):
    info = dict(line.strip().split(":", 1) for line in run("xwininfo", "-id", window()).splitlines() if ":" in line)
    xdo("mousemove", int(info["Absolute upper-left X"]) + x, int(info["Absolute upper-left Y"]) + y)


def press(point):
    move(*point)
    time.sleep(0.1)
    xdo("click", 1)
    xdo("mousemove", 5, 5)
    time.sleep(0.4)


def until(check, what):
    end = time.time() + WAIT
    while True:
        try:
            return check(Screen())
        except Doubt as doubt:
            if time.time() > end:
                raise Doubt(f"{what}: {doubt}") from None


def inside(point, box):
    x, y, width, height = box
    return x <= point[0] <= x + width and y <= point[1] <= y + height


def target(screen, name, title=None):
    lines = screen.lines()
    named = [(point, box) for label, point, box in screen.buttons() if label == plain(name)]
    elsewhere = [point for point in places(lines, name) if not any(inside(point, box) for _, box in named)]
    found = once([point for point, _ in named] + elsewhere)
    if title:
        anchors = places(lines, title)
        if len(anchors) != 1:
            raise Doubt(f"{title!r} is at {anchors}")
        x, y = anchors[0]
        found = [(a, b) for a, b in found if abs(a - x) <= 140 and 0 < b - y <= 100]
    if len(found) != 1:
        raise Doubt(f"{name!r} is at {found}, nothing clicked")
    return found[0]


def expect(screen, text, wanted):
    if bool(places(screen.lines(), text)) != wanted:
        raise Doubt("not on the screen" if wanted else "still on the screen")


class Scenario:
    def bot(self, *names):
        for name in names:
            (HOME / "botz" / name).mkdir(parents=True, exist_ok=True)
            (HOME / "botz" / name / "AGENTS.md").write_text(f"# {name}\n")

    def say(self, bot, role, text, minutes="1"):
        folder = HOME / ".claude/projects" / f"-home-qa-botz-{bot}"
        folder.mkdir(parents=True, exist_ok=True)
        content = text.replace("\\n", "\n")
        entry = {"type": role, "uuid": str(uuid.uuid4()), "sessionId": "s", "cwd": f"/home/qa/botz/{bot}", "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60 * int(minutes))), "message": {"role": role, "id": uuid.uuid4().hex, "stop_reason": "end_turn", "content": [{"type": "text", "text": content}]}}
        with open(folder / "s.jsonl", "a") as out:
            out.write(json.dumps(entry, separators=(",", ":")) + "\n")

    def open(self, view="chat", bot="writer", width="1300", height="900"):
        shared = {"layout": "bots", "frame.welcomed": "finished", "bots.view": view, "bots.selected": bot}
        (APP / "shared.json").write_text(json.dumps(shared))
        subprocess.Popen(["herdr-app"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        for _ in range(60):
            if subprocess.run(["herdr-app", "status"], capture_output=True).returncode == 0:
                break
            time.sleep(0.5)
        run("herdr-app", "do", "layout.switch", "--name", "bots")
        time.sleep(1)
        xdo("windowsize", "--sync", window(), width, height)
        button_boxes()
        press((int(width) // 2, 30))
        until(lambda screen: expect(screen, "Search", True), "open")

    def sql(self, statement):
        run("sqlite3", "-cmd", ".timeout 2000", str(HOME / "botz/bots.db"), statement)

    def see(self, text):
        until(lambda screen: expect(screen, text, True), f"see {text!r}")

    def gone(self, text):
        until(lambda screen: expect(screen, text, False), f"gone {text!r}")

    def click(self, name, near=None, title=None):
        if near not in (None, "near"):
            raise ValueError("use: click NAME near TITLE")
        press(until(lambda screen: target(screen, name, title), f"click {name!r}"))

    def icon(self, name):
        press(ICONS[name])

    def key(self, *keys):
        xdo("key", *keys)

    def paste(self, text):
        clipboard = subprocess.Popen(["xclip", "-selection", "clipboard"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        clipboard.communicate(text.encode())
        time.sleep(0.3)
        xdo("key", "ctrl+v")

    def wheel(self, text, direction, notches="3"):
        move(*until(lambda screen: target(screen, text), f"wheel {text!r}"))
        xdo("click", "--repeat", notches, "--delay", 40, 5 if direction == "down" else 4)

    def drag(self, start, end):
        first = until(lambda screen: target(screen, start), f"drag {start!r}")
        last = until(lambda screen: target(screen, end), f"drag to {end!r}")
        move(*first)
        xdo("mousedown", 1)
        for step in range(1, 13):
            move(*(a + (b - a) * step // 12 for a, b in zip(first, last)))
            time.sleep(0.03)
        xdo("mouseup", 1)

    def shot(self, name):
        Path("/tmp/pictures").mkdir(exist_ok=True)
        Screen()
        shutil.copy("/tmp/screen.png", f"/tmp/pictures/{name}.png")

    def errors(self):
        errors = json.loads(run("herdr-app", "status"))["errors"]
        if errors:
            raise Doubt(f"the app has errors: {errors}")


def prepare():
    (APP / "mods").mkdir(parents=True)
    (APP / "layouts").mkdir()
    (HOME / "botz").mkdir()
    shutil.copytree("/code/mods/bots", APP / "mods/bots")
    shutil.copy("/code/layouts/bots.json", APP / "layouts/bots.json")
    for program in (["Xvfb", ":9", "-screen", "0", "1920x1200x24"], ["openbox"]):
        subprocess.Popen(program, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        time.sleep(1)
    bus = dict(line.rstrip(";").split("=", 1) for line in run("dbus-launch", "--sh-syntax").splitlines() if "=" in line)
    os.environ["DBUS_SESSION_BUS_ADDRESS"] = bus["DBUS_SESSION_BUS_ADDRESS"].strip("'")
    subprocess.Popen(["/usr/libexec/at-spi-bus-launcher", "--launch-immediately"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    time.sleep(1)
    for name in ("IsEnabled", "ScreenReaderEnabled"):
        run("dbus-send", "--session", "--print-reply", "--dest=org.a11y.Bus", "/org/a11y/bus", "org.freedesktop.DBus.Properties.Set", "string:org.a11y.Status", f"string:{name}", "variant:boolean:true")


def main(path):
    os.dup2(os.open(os.devnull, os.O_WRONLY), 2)
    prepare()
    scenario = Scenario()
    for number, line in enumerate(Path(path).read_text().splitlines(), 1):
        words = shlex.split(line, comments=True)
        if not words:
            continue
        try:
            getattr(scenario, words[0])(*words[1:])
        except Exception as error:
            print(f"line {number}: {line.strip()}\n  {type(error).__name__}: {error}")
            scenario.shot("failure")
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
