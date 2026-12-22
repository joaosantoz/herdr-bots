export const lookChoices = {
  color: [
    { id: "ansi1", label: "Red" },
    { id: "ansi2", label: "Green" },
    { id: "ansi3", label: "Amber" },
    { id: "ansi4", label: "Blue" },
    { id: "ansi5", label: "Purple" },
    { id: "ansi6", label: "Teal" },
    { id: "ansi8", label: "Gray" },
  ],
  body: [
    { id: "0", label: "Circle" },
    { id: "1", label: "Square" },
    { id: "2", label: "Ghost" },
    { id: "3", label: "Hexagon" },
    { id: "4", label: "Pebble" },
    { id: "5", label: "Drop" },
    { id: "6", label: "Flower" },
    { id: "7", label: "Dome" },
  ],
  extra: [
    { id: "none", label: "No accessory" },
    { id: "0", label: "Antenna" },
    { id: "1", label: "Cap" },
    { id: "2", label: "Glasses" },
    { id: "3", label: "Headphones" },
    { id: "4", label: "Bow tie" },
    { id: "5", label: "Sprout" },
    { id: "6", label: "Crown" },
    { id: "7", label: "Straw hat" },
    { id: "8", label: "Halo" },
    { id: "9", label: "Two antennas" },
    { id: "10", label: "Party hat" },
    { id: "11", label: "Mustache" },
  ],
};

export const unchosenLook = { color: null, body: null, extra: null };

function numberFrom(name) {
  const total = [...name].reduce((sum, letter) => Math.imul(sum ^ letter.codePointAt(0), 16777619), 2166136261);
  const mixed = Math.imul(total ^ (total >>> 15), 2246822507);
  return (mixed ^ (mixed >>> 13)) >>> 0;
}

function lookFromName(name) {
  const seed = numberFrom(name);
  return { color: `ansi${((seed >>> 8) % 6) + 1}`, body: String(seed % 5), extra: String((seed >>> 17) % 8) };
}

const eachPart = (choose) => Object.fromEntries(Object.entries(lookChoices).map(([part, options]) => [part, choose(part, options)]));

export function lookOf(name, chosen) {
  const derived = lookFromName(name);
  return eachPart((part, options) => (options.some((option) => option.id === chosen[part]) ? chosen[part] : derived[part]));
}

export function surprisingLook(current) {
  return eachPart((part, options) => {
    const others = options.filter((option) => option.id !== current[part]);
    return others[Math.floor(Math.random() * others.length)].id;
  });
}
