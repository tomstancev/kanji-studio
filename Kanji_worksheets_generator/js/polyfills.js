// Newer JavaScript built-ins that the bundled PDF.js needs but some current browsers lack
// (e.g. Firefox 140 ESR has no Map.prototype.getOrInsertComputed). Loaded in the page and
// in the PDF.js worker; does nothing where the browser already has them.
const define = (target, name, value) => {
  if (typeof target[name] !== 'function') {
    Object.defineProperty(target, name, { value, writable: true, configurable: true });
  }
};

for (const proto of [Map.prototype, WeakMap.prototype]) {
  define(proto, 'getOrInsert', function getOrInsert(key, value) {
    if (!this.has(key)) this.set(key, value);
    return this.get(key);
  });
  define(proto, 'getOrInsertComputed', function getOrInsertComputed(key, compute) {
    if (!this.has(key)) this.set(key, compute(key));
    return this.get(key);
  });
}

define(Math, 'sumPrecise', (values) => {
  let sum = -0;
  for (const v of values) sum += v;
  return sum;
});

define(Promise, 'try', function promiseTry(fn, ...args) {
  return new this((resolve) => { resolve(fn(...args)); });
});
