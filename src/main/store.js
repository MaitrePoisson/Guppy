const fs = require('fs');
const path = require('path');

// JSON storage: atomic write (tmp + rename), tolerates a missing or corrupted file.
class JsonStore {
  constructor(file, defaults) {
    this.file = file;
    this.defaults = defaults;
  }

  read() {
    let raw;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch {
      return structuredClone(this.defaults); // missing or unreadable
    }
    try {
      return JSON.parse(raw);
    } catch {
      try { fs.copyFileSync(this.file, this.file + '.bak'); } catch {} // keeps the corrupted file
      return structuredClone(this.defaults);
    }
  }

  write(data) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { JsonStore };
