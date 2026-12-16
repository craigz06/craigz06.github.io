// The browser's File System Access handles, over a real folder, so the
// tests run the same code the pages run.
const fs = require('fs');
const path = require('path');
const notFound = p => Object.assign(new Error('Not found: ' + p), { name: 'NotFoundError' });
const fileLike = p => {
  const bytes = fs.readFileSync(p);
  return { name: path.basename(p), size: bytes.length, text: async () => bytes.toString('utf8'),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
};
function file(p) {
  return {
    kind: 'file', name: path.basename(p),
    getFile: async () => fileLike(p),
    createWritable: async () => {
      const parts = [];
      return {
        write: async d => parts.push(typeof d === 'string' ? Buffer.from(d) : d.arrayBuffer ? Buffer.from(await d.arrayBuffer()) : Buffer.from(d)),
        close: async () => fs.writeFileSync(p, Buffer.concat(parts))
      };
    }
  };
}
function dir(p) {
  const handle = {
    kind: 'directory', name: path.basename(p),
    getDirectoryHandle: async (name, o) => {
      const q = path.join(p, name);
      if (!fs.existsSync(q)) { if (!(o && o.create)) throw notFound(q); fs.mkdirSync(q); }
      return dir(q);
    },
    getFileHandle: async (name, o) => {
      const q = path.join(p, name);
      if (!fs.existsSync(q)) { if (!(o && o.create)) throw notFound(q); fs.writeFileSync(q, ''); }
      return file(q);
    },
    removeEntry: async name => fs.rmSync(path.join(p, name)),
    entries: async function* () {
      for (const e of fs.readdirSync(p, { withFileTypes: true })) yield [e.name, e.isDirectory() ? dir(path.join(p, e.name)) : file(path.join(p, e.name))];
    }
  };
  return handle;
}
module.exports = dir;
