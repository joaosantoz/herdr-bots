export const controlCharacters = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

// A terminal takes control characters as keys. A lone \r becomes a space, because a new line would escape a quote.
export const withoutKeys = (text) => text.replace(/\r\n/g, "\n").replace(/\r/g, " ").replace(controlCharacters, "");
