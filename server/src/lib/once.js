// Runs fn the first time only. For module listen() functions: subscribing twice would double every audit entry
// and every email.
module.exports = function once(fn) {
  let done = false;
  return (...args) => {
    if (done) return undefined;
    done = true;
    return fn(...args);
  };
};
