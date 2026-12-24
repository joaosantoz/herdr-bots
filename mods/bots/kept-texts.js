export class KeptTexts {
  constructor(mostTexts, mostCharacters) {
    this.mostTexts = mostTexts;
    this.mostCharacters = mostCharacters;
    this.clear();
  }

  clear() {
    this.texts = new Map();
    this.characters = 0;
  }

  forget(key) {
    if (!this.texts.delete(key)) return;
    this.characters -= key.length;
  }

  read(key, work) {
    const found = this.texts.get(key) ?? work();
    this.forget(key);
    this.texts.set(key, found);
    this.characters += key.length;
    while (this.texts.size > 1 && (this.texts.size > this.mostTexts || this.characters > this.mostCharacters)) this.forget(this.texts.keys().next().value);
    return found;
  }
}
